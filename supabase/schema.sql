-- Campus Memory shared resources. Run in Supabase SQL Editor.
create extension if not exists pgcrypto;
create table if not exists public.profiles(
 id uuid primary key references auth.users(id) on delete cascade,
 role text not null default 'student' check(role in('student','faculty','admin')),
 full_name text, created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
create or replace function public.cm_handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into public.profiles(id,role,full_name) values(new.id,'student',coalesce(new.raw_user_meta_data->>'full_name',split_part(new.email,'@',1))) on conflict(id) do nothing;
 return new;
end; $$;
drop trigger if exists cm_on_auth_user_created on auth.users;
create trigger cm_on_auth_user_created after insert on auth.users for each row execute procedure public.cm_handle_new_user();
create or replace function public.cm_is_staff() returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.profiles where id=auth.uid() and role in('faculty','admin')); $$;
create or replace function public.cm_is_admin() returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.profiles where id=auth.uid() and role='admin'); $$;
drop policy if exists profile_select_own on public.profiles;
create policy profile_select_own on public.profiles for select to authenticated using(id=auth.uid() or public.cm_is_admin());
create table if not exists public.campus_resources(
 id uuid primary key default gen_random_uuid(), title text not null,
 category text not null default 'other' check(category in('assignment','project','exam','notice','notes','other')),
 description text not null default '', subject_id text, subject_name text not null default '',
 batch text not null default 'All students', deadline timestamptz, file_path text not null unique,
 file_name text not null, content_type text not null default 'application/octet-stream',
 file_size bigint not null default 0 check(file_size>=0), metadata jsonb not null default '{}'::jsonb,
 uploader_id uuid not null references auth.users(id), published boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists campus_resources_published_created_idx on public.campus_resources(published,created_at desc);
create index if not exists campus_resources_category_idx on public.campus_resources(category);
alter table public.campus_resources enable row level security;
grant select, insert, update, delete on public.campus_resources to authenticated;
drop policy if exists resources_read_published on public.campus_resources;
create policy resources_read_published on public.campus_resources for select to authenticated using(published=true or uploader_id=auth.uid() or public.cm_is_admin());
drop policy if exists resources_insert_staff on public.campus_resources;
create policy resources_insert_staff on public.campus_resources for insert to authenticated with check(public.cm_is_staff() and uploader_id=auth.uid());
drop policy if exists resources_update_staff on public.campus_resources;
create policy resources_update_staff on public.campus_resources for update to authenticated using(public.cm_is_admin() or(public.cm_is_staff() and uploader_id=auth.uid())) with check(public.cm_is_admin() or(public.cm_is_staff() and uploader_id=auth.uid()));
drop policy if exists resources_delete_staff on public.campus_resources;
create policy resources_delete_staff on public.campus_resources for delete to authenticated using(public.cm_is_admin() or(public.cm_is_staff() and uploader_id=auth.uid()));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('campus-resources','campus-resources',false,20971520,array['application/pdf','image/png','image/jpeg','image/webp','text/plain','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict(id) do update set public=false,file_size_limit=20971520;
drop policy if exists resource_files_upload_staff_own_folder on storage.objects;
create policy resource_files_upload_staff_own_folder on storage.objects for insert to authenticated with check(bucket_id='campus-resources' and public.cm_is_staff() and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists resource_files_read_published on storage.objects;
create policy resource_files_read_published on storage.objects for select to authenticated using(bucket_id='campus-resources' and exists(select 1 from public.campus_resources r where r.file_path=storage.objects.name and(r.published=true or r.uploader_id=auth.uid() or public.cm_is_admin())));
drop policy if exists resource_files_delete_staff on storage.objects;
create policy resource_files_delete_staff on storage.objects for delete to authenticated using(bucket_id='campus-resources' and(public.cm_is_admin() or(public.cm_is_staff() and(storage.foldername(name))[1]=auth.uid()::text)));
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='campus_resources') then
  alter publication supabase_realtime add table public.campus_resources;
 end if;
end $$;