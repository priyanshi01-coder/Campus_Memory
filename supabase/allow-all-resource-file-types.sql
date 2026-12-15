-- Run once in Supabase SQL Editor if the campus-resources bucket was created earlier.
-- This removes the MIME-type allowlist so faculty/admin can upload any file type.
update storage.buckets
set allowed_mime_types = null,
    file_size_limit = 20971520,
    public = false
where id = 'campus-resources';
