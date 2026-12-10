# View as student

School admin → Users → a student → **View as student**. The admin gets a real
session of that student for 30 minutes, read-only.

Rules: active students of the admin's school with a confirmed email; never
admins, teachers or super admins. One school per view. Audit: `view_as_sessions`.

## Where read-only is enforced

| Path | Guard |
|---|---|
| PostgREST tables and RPCs (SECURITY DEFINER too) | `view_as_guard()` pre-request → read-only transaction |
| Storage | restrictive policies on `storage.objects` |
| GoTrue password/email/phone, MFA, OAuth consent | triggers (these freeze the student too while the view is open) |
| Server actions, API routes (service role) | `lib/view-as/proxy-guard.ts` blocks non-GET |
| Pages | proxy keeps the view inside `/dashboard` |

Not covered: edge functions that write with the service role (`spend-points`,
`check-achievements`).

A migration that redefines `app_private.custom_access_token_hook` must keep the
`view_as` claim wrapper (the proxy guard and banner depend on it).

An RPC or page that lazily writes on read fails during a view.
