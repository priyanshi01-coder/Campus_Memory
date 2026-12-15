# Supabase setup

1. Open Supabase Dashboard → SQL Editor → New query.
2. Paste and run all of `schema.sql`.
3. In Authentication → Users, create institution-controlled Faculty and Admin accounts. Do not allow staff self-registration.
4. Promote each staff profile by running SQL with the exact email:

```sql
update public.profiles p set role='faculty' from auth.users u where p.id=u.id and lower(u.email)=lower('faculty@example.edu');
-- For the admin account, change 'faculty' to 'admin'.
```

Student sign-ups through the login page receive the student role automatically. The browser publishable key is in `assets/js/supabase.js`; it is designed for frontend use. Never add a service-role key or database password to frontend code.

This initial integration provides shared authenticated uploads and a private resource library. Existing demo users/seed records remain local-only; test with one provisioned staff account and one real student account before using institutional data.