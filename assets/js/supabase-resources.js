const CM_RESOURCE_BUCKET="campus-resources";
async function cmUploadCampusResource(file,fields){
 if(!window.cmSupabase) throw new Error("Supabase client is not configured.");
 if(!file) throw new Error("Choose a file.");
 if(file.size>20*1024*1024) throw new Error("File must be 20 MB or smaller.");
 const {data:ad,error:ae}=await cmSupabase.auth.getUser(); if(ae||!ad.user) throw new Error("Please sign in again.");
 const {data:p,error:pe}=await cmSupabase.from("profiles").select("role,full_name").eq("id",ad.user.id).single(); if(pe) throw pe;
 if(!["faculty","admin"].includes(p.role)) throw new Error("Only faculty/admin accounts can upload.");
 const id=crypto.randomUUID(), name=file.name.replace(/[^a-zA-Z0-9._-]/g,"_").slice(-100)||"file", path=ad.user.id+"/"+id+"-"+name;
 const {error:ue}=await cmSupabase.storage.from(CM_RESOURCE_BUCKET).upload(path,file,{upsert:false,contentType:file.type||"application/octet-stream"});
 if(ue) throw ue;
 const row={id,title:fields.title,category:fields.category||"other",description:fields.description||"",subject_id:fields.subject_id||null,subject_name:fields.subject_name||"",batch:fields.batch||"All students",deadline:fields.deadline||null,file_path:path,file_name:file.name,content_type:file.type||"application/octet-stream",file_size:file.size,metadata:fields.metadata||{},uploader_id:ad.user.id,published:true};
 const {data,error}=await cmSupabase.from("campus_resources").insert(row).select().single();
 if(error){await cmSupabase.storage.from(CM_RESOURCE_BUCKET).remove([path]);throw error;} return data;
}
async function cmFetchCampusResources(categories){
 let q=cmSupabase.from("campus_resources").select("*").eq("published",true).order("created_at",{ascending:false});
 if(categories?.length) q=q.in("category",categories);
 const {data,error}=await q;if(error)throw error;return data||[];
}
async function cmCampusResourceUrl(r,download){
 const {data,error}=await cmSupabase.storage.from(CM_RESOURCE_BUCKET).createSignedUrl(r.file_path,60,download?{download:r.file_name||true}:{});
 if(error)throw error;return data.signedUrl;
}
function cmWatchCampusResources(callback){
 return cmSupabase.channel("campus-resources-live").on("postgres_changes",{event:"*",schema:"public",table:"campus_resources"},callback).subscribe();
}
function cmEscapeResource(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}