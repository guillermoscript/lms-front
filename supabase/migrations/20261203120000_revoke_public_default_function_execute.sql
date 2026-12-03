-- Postgres also grants EXECUTE on every new function to PUBLIC (anon is a member).
-- That grant comes from the global default ACL, so the schema-scoped revoke in
-- 20261127120000 does not cover it. Close it too.
-- RPCs the browser needs must be granted explicitly (incl. helpers called by RLS policies).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
