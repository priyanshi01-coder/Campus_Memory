/* ===== Campus Memory — AI layer =====
   Campus AI and document extraction call our own serverless endpoint (/api/ai), which talks to
   Google Gemini using a key that lives only on the server (Vercel environment variable).
   Nothing secret ever reaches the browser. If the endpoint is unreachable or not configured
   (for example when running from a plain local file server), Campus AI automatically falls back
   to a deterministic local lookup so the assistant never just breaks. */

const CM_DEMO_TODAY = "2026-08-08"; // the demo world's "today" (matches the seed data)
const CM_AI_ENDPOINT = "/api/ai";

// Earlier versions stored an API key in the browser. Remove any leftover so it can't linger.
try { localStorage.removeItem("cm_api_key"); } catch (e) {}

function cmEscape(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Turn model text into safe HTML: escape everything, then allow **bold**, "- " bullets and line breaks.
function cmFormatAI(text) {
  return cmEscape(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/^\s*[-*•]\s+/gm, "• ")
    .replace(/\n/g, "<br/>");
}

/** Is the AI service reachable and configured on the server? -> { reachable, configured } */
async function cmAIStatus() {
  try {
    const r = await fetch(CM_AI_ENDPOINT, { cache: "no-store" });
    if (!r.ok) return { reachable: false, configured: false };
    const d = await r.json();
    return { reachable: true, configured: !!d.configured };
  } catch (e) {
    return { reachable: false, configured: false };
  }
}

async function cmPostAI(payload) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 35000);
  try {
    const res = await fetch(CM_AI_ENDPOINT, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: ctl.signal,
    });
    let data = {};
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      const err = new Error(data.message || ("The AI service responded with " + res.status));
      err.code = data.error || "http_" + res.status;
      throw err;
    }
    return data;
  } catch (e) {
    if (e.name === "AbortError") { const err = new Error("The AI service took too long to respond."); err.code = "timeout"; throw err; }
    if (!e.code) { const err = new Error("Could not reach the AI service."); err.code = "network"; throw err; }
    throw e;
  } finally { clearTimeout(timer); }
}

function cmGroundingSnapshot() {
  const db = cmDB();
  const user = cmCurrentUser();
  const sub = id => ((db.subjects || []).find(s => s.id === id) || { name: id }).name;
  const lines = [];
  lines.push(`Today's date in this demo: ${CM_DEMO_TODAY}`);
  lines.push(`Student: ${user ? user.name : "Unknown"}${user && user.roll ? " (" + user.roll + ")" : ""}`);
  lines.push("\nASSIGNMENTS:");
  (db.assignments || []).forEach(a => lines.push(`- ${a.title} [${sub(a.subject)}] due ${a.deadline}, status ${a.status}, priority ${a.priority}/100` +
    (a.topics && a.topics.length ? `, topics: ${a.topics.join("; ")}` : "") + (a.instructions ? `, instructions: ${a.instructions}` : "")));
  lines.push("\nEXAMS:");
  (db.exams || []).forEach(e => lines.push(`- ${sub(e.subject)} ${e.type} on ${e.date} ${e.time || ""} at ${e.room || "TBA"}`));
  lines.push("\nATTENDANCE (threshold " + ((db.attendance || {}).threshold || 75) + "%):");
  ((db.attendance || {}).subjects || []).forEach(s => lines.push(`- ${sub(s.id)}: ${s.pct}%`));
  lines.push("\nTIMELINE EVENTS:");
  [...(db.timeline || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .forEach(t => lines.push(`- ${t.date} ${t.time || ""} [${sub(t.subject)}] ${t.type}: ${t.title}`));
  lines.push("\nDOCUMENTS:");
  (db.documents || []).forEach(d => lines.push(`- ${d.title} [${sub(d.subject)}] uploaded by ${d.uploadedBy} on ${d.date}, status ${d.status}`));
  lines.push("\nKNOWLEDGE BASE:");
  (db.knowledgeBase || []).forEach(k => lines.push(`- Q: ${k.q} | A: ${k.a} | trust: ${k.trust}`));
  return lines.join("\n");
}

/**
 * Ask Campus AI. Calls onAnswer(html, source) once resolved.
 * source is "live-api" (answered by Gemini) or "local-memory" / "local-memory-fallback".
 */
async function cmAskAI(question, onAnswer) {
  try {
    const data = await cmPostAI({ mode: "chat", question, snapshot: cmGroundingSnapshot() });
    if (!data.answer) throw new Error("Empty response");
    onAnswer(cmFormatAI(data.answer), "live-api");
  } catch (err) {
    console.warn("Live AI call failed, falling back to local memory:", err.message);
    onAnswer(cmLocalAnswer(question) +
      `<br/><br/><span style="font-size:11px;color:var(--text-muted)">(Live AI unavailable: ${cmEscape(String(err.message).replace(/[.\s]+$/, ""))}. Showing a locally-grounded answer instead.)</span>`,
      "local-memory-fallback");
  }
}

function cmFileToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("Could not read that file."));
    fr.onload = () => resolve(String(fr.result).split(",")[1] || "");
    fr.readAsDataURL(file);
  });
}

/**
 * Extract structured academic info from a document with Gemini.
 * input: { file: File } or { text: string, fileName?: string }  ->  { fields, model }
 */
async function cmExtractDocument(input) {
  const subjects = (cmDB().subjects || []).map(s => ({ id: s.id, name: s.name }));
  const body = { mode: "extract", subjects, today: CM_DEMO_TODAY };
  if (input.file) {
    const f = input.file;
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    if (f.size > 2.5 * 1024 * 1024) throw new Error("That file is too large — please use one under 2.5 MB.");
    if (ext === "txt" || f.type === "text/plain") {
      body.text = await f.text();
    } else {
      const guess = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" }[ext];
      body.mimeType = f.type || guess;
      body.data = await cmFileToBase64(f);
    }
  } else {
    body.text = input.text;
  }
  return cmPostAI(body);
}

function cmSourceChip(label) { return `<span class="badge badge-accent" style="margin:4px 6px 0 0;display:inline-flex">📎 ${label}</span>`; }

function cmLocalAnswer(q) {
  const db = cmDB();
  const ql = q.toLowerCase();
  const sub = id => (db.subjects || []).find(s => s.id === id) || { name: id };
  const fmt = iso => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

  if (ql.includes("due this week") || ql.includes("prioritize") || ql.includes("this week")) {
    const upcoming = [...(db.assignments || [])].filter(a => a.status !== "submitted").sort((a, b) => b.priority - a.priority).slice(0, 3);
    if (!upcoming.length) return "You're all caught up — nothing urgent is pending in Campus Memory right now.";
    return `Here's what I'd prioritize, ranked by urgency:<br/><br/>` +
      upcoming.map((a, i) => `${i + 1}. <b>${a.title}</b> (${sub(a.subject).name}) — due ${fmt(a.deadline)}, priority ${a.priority}/100`).join("<br/>") +
      `<br/><br/>` + upcoming.map(a => cmSourceChip(a.title)).join("");
  }
  if (ql.includes("exam")) {
    const exams = [...(db.exams || [])].sort((a, b) => new Date(a.date) - new Date(b.date)).slice(0, 3);
    if (!exams.length) return "I couldn't find any upcoming exams in Campus Memory.";
    return `Your next exams:<br/><br/>` + exams.map(e => `• <b>${sub(e.subject).name}</b> ${e.type} — ${fmt(e.date)}, ${e.time}, ${e.room}`).join("<br/>") +
      `<br/><br/>` + exams.map(e => cmSourceChip(`${sub(e.subject).name} ${e.type}`)).join("");
  }
  if (ql.includes("attend")) {
    const rows = db.attendance.subjects || [];
    return `Your attendance (threshold ${db.attendance.threshold}%):<br/><br/>` + rows.map(s => `• ${sub(s.id).name}: <b>${s.pct}%</b>`).join("<br/>") +
      `<br/><br/>${cmSourceChip("Attendance records")}`;
  }
  if (ql.includes("miss") || ql.includes("yesterday") || ql.includes("absent")) {
    const items = (db.timeline || []).filter(t => t.date === "2026-08-07");
    if (!items.length) return "I couldn't find that information in Campus Memory.";
    return `On 7 August:<br/><br/>` + items.map(t => `• <b>${sub(t.subject).name}</b>: ${t.title}`).join("<br/>") +
      `<br/><br/>Tip: use "What did I miss?" for a full multi-day summary.<br/><br/>` + items.map(t => cmSourceChip(t.title)).join("");
  }
  if (ql.includes("document") || ql.includes("upload")) {
    const docs = (db.documents || []).slice(0, 4);
    if (!docs.length) return "I couldn't find that information in Campus Memory.";
    return `Recently uploaded documents:<br/><br/>` + docs.map(d => `• <b>${d.title}</b> — ${sub(d.subject).name}`).join("<br/>") +
      `<br/><br/>` + docs.map(d => cmSourceChip(d.title)).join("");
  }
  const kb = (db.knowledgeBase || []).find(k => ql.split(" ").some(w => w.length > 3 && k.q.toLowerCase().includes(w)));
  if (kb) return `${kb.a}<br/><br/>${cmSourceChip(kb.q)}`;

  return "I couldn't find that information in Campus Memory. Try asking about assignments, exams, attendance, or what you missed.";
}
