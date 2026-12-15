/* Campus Memory Supabase client. Publishable key is browser-safe; RLS enforces access. */
(function(){
 const url="https://idvhqtnanratmnxbdvba.supabase.co";
 const key="sb_publishable_e1n7w0Bv1Bdsq27_APbfmg_iDfkMF6c";
 if(!window.supabase?.createClient){console.error("Supabase JS failed to load");return;}
 window.cmSupabase=window.supabase.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
})();