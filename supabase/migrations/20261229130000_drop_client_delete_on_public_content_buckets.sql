-- Any logged-in user could delete any school's files in `course-images` and
-- `landing-page-assets`: both DELETE policies checked only the bucket. No client
-- deletes from these buckets (the asset library, landing-page and account
-- deletion paths all check ownership and use the service role, which bypasses
-- RLS), so the policies are dropped rather than narrowed.
DROP POLICY IF EXISTS "Authenticated users can delete course images" ON storage.objects;
DROP POLICY IF EXISTS "Tenant admins can delete landing page assets" ON storage.objects;
