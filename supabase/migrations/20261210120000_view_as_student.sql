-- View as student: a school admin gets a real session of one of their students
-- so they see exactly what that student sees, and the database refuses every
-- write made with it.
--
-- The guard is keyed on the auth session id, not on a client-controlled flag:
--   * PostgREST (tables and RPCs, SECURITY DEFINER included): pre-request makes
--     the transaction read-only.
--   * Storage: restrictive policies.
--   * GoTrue: triggers block credential changes while a view is open.
--   * Next.js (server actions use the service role): proxy.ts, via the
--     `view_as` claim added below.

CREATE TABLE public.view_as_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Plain uuids on purpose: this is the audit trail, it outlives accounts.
  admin_id uuid NOT NULL,
  target_user_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  session_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ended_at timestamptz
);

CREATE INDEX view_as_sessions_open_target_idx
  ON public.view_as_sessions (target_user_id) WHERE ended_at IS NULL;

ALTER TABLE public.view_as_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.view_as_sessions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.view_as_sessions TO service_role;

-- True for any view-as session, ended or expired ones too: an access token can
-- outlive the view and must never regain write access.
CREATE FUNCTION public.is_view_as()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.view_as_sessions
    WHERE session_id = (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id')::uuid
  );
$$;

CREATE FUNCTION public.view_as_guard()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claims jsonb := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb;
  v_view public.view_as_sessions;
BEGIN
  IF v_claims ->> 'session_id' IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_view FROM public.view_as_sessions
  WHERE session_id = (v_claims ->> 'session_id')::uuid;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_view.ended_at IS NOT NULL OR v_view.expires_at <= now() THEN
    RAISE EXCEPTION 'view-as session has ended' USING ERRCODE = '42501';
  END IF;

  -- One school only: the target may belong to others.
  IF (v_claims ->> 'tenant_id') IS DISTINCT FROM v_view.tenant_id::text THEN
    RAISE EXCEPTION 'view-as session is limited to one school' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('transaction_read_only', 'on', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.is_view_as() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.view_as_guard() TO anon, authenticated, service_role;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.view_as_guard';
NOTIFY pgrst, 'reload config';

-- Storage does not go through PostgREST.
CREATE POLICY view_as_no_insert ON storage.objects AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (NOT public.is_view_as());
CREATE POLICY view_as_no_update ON storage.objects AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (NOT public.is_view_as());
CREATE POLICY view_as_no_delete ON storage.objects AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.is_view_as());

-- GoTrue has no request claims, so credential changes are frozen for the target
-- while a view is open (at most 30 minutes, the student included).
CREATE FUNCTION public.view_as_block_credential_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid;
BEGIN
  v_user := COALESCE(to_jsonb(NEW) ->> 'user_id', to_jsonb(NEW) ->> 'id')::uuid;
  IF EXISTS (
    SELECT 1 FROM public.view_as_sessions
    WHERE target_user_id = v_user AND ended_at IS NULL AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'account changes are blocked while an administrator is viewing this account';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER view_as_block_credentials
  BEFORE UPDATE ON auth.users
  FOR EACH ROW
  WHEN (
    OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password
    OR OLD.email IS DISTINCT FROM NEW.email
    OR OLD.phone IS DISTINCT FROM NEW.phone
    OR OLD.email_change IS DISTINCT FROM NEW.email_change
  )
  EXECUTE FUNCTION public.view_as_block_credential_change();

CREATE TRIGGER view_as_block_mfa
  BEFORE INSERT ON auth.mfa_factors
  FOR EACH ROW EXECUTE FUNCTION public.view_as_block_credential_change();

-- An OAuth grant (MCP connectors) would outlive the view.
DO $$
BEGIN
  IF to_regclass('auth.oauth_consents') IS NOT NULL THEN
    CREATE TRIGGER view_as_block_oauth_consent
      BEFORE INSERT OR UPDATE ON auth.oauth_consents
      FOR EACH ROW EXECUTE FUNCTION public.view_as_block_credential_change();
  END IF;
END;
$$;

CREATE FUNCTION public.view_as_end(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session uuid;
BEGIN
  UPDATE public.view_as_sessions
  SET ended_at = COALESCE(ended_at, now())
  WHERE id = p_id
  RETURNING session_id INTO v_session;

  DELETE FROM auth.sessions WHERE id = v_session;
END;
$$;

REVOKE ALL ON FUNCTION public.view_as_end(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.view_as_end(uuid) TO service_role;

-- Wraps the token hook to add the `view_as` claim proxy.ts reads.
-- A later migration that redefines custom_access_token_hook must keep this.
ALTER FUNCTION app_private.custom_access_token_hook(jsonb) RENAME TO custom_access_token_hook_base;

CREATE FUNCTION app_private.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  result jsonb := app_private.custom_access_token_hook_base(event);
  v_view public.view_as_sessions;
BEGIN
  SELECT * INTO v_view FROM public.view_as_sessions
  WHERE session_id = (result -> 'claims' ->> 'session_id')::uuid;

  IF FOUND THEN
    result := jsonb_set(result, '{claims,view_as}', jsonb_build_object(
      'id', v_view.id,
      'exp', floor(extract(epoch FROM v_view.expires_at))
    ));
  END IF;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION app_private.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.custom_access_token_hook(jsonb) TO supabase_auth_admin;
