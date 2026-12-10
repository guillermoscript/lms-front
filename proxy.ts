import createIntlMiddleware from 'next-intl/middleware'
import { type NextRequest, NextResponse } from 'next/server'
import { updateSession } from '@/lib/supabase/proxy'
import { accessTokenFromCookies, jwtClaims } from '@/lib/supabase/session-cookie'
import { getSafeNextPath } from '@/lib/auth/safe-next-path'
import { isProtectedPath } from '@/lib/auth/route-access'
import { cookieDomainForHost } from '@/lib/tenant/cookie-domain'
import { guardChallengePath } from '@/lib/challenges/proxy-guard'
import { createServerClient } from '@supabase/ssr'
import { locales, defaultLocale } from './i18n'
import { VIEW_AS_EXIT_PATH } from '@/lib/view-as/claim'
import { viewAsVerdict } from '@/lib/view-as/proxy-guard'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!

async function checkSuperAdmin(userId: string): Promise<boolean> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/super_admins?user_id=eq.${userId}&select=user_id&limit=1`,
      {
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          Accept: 'application/json',
        },
      }
    )
    if (!res.ok) return false
    const rows = await res.json()
    return Array.isArray(rows) && rows.length > 0
  } catch {
    return false
  }
}

const DEFAULT_TENANT_ID = '00000000-0000-0000-0000-000000000001'

// Short-TTL in-memory cache for tenant slug -> {id, status} lookups.
// Module scope persists for the life of the Edge isolate, so this avoids a
// DB round trip on every request for a mapping that rarely changes. TTL
// keeps a deactivated tenant from staying "active" for long after a status
// flip, without needing external cache infra.
const TENANT_LOOKUP_TTL_MS = 60_000
const tenantLookupCache = new Map<string, { tenant: { id: string; status: string } | null; expiresAt: number }>()

function getCachedTenantLookup(slug: string) {
  const entry = tenantLookupCache.get(slug)
  if (entry && entry.expiresAt > Date.now()) return entry.tenant
  return undefined
}

function setCachedTenantLookup(slug: string, tenant: { id: string; status: string } | null) {
  tenantLookupCache.set(slug, { tenant, expiresAt: Date.now() + TENANT_LOOKUP_TTL_MS })
}

// Strip port from domain for hostname comparisons
const PLATFORM_DOMAIN_RAW = process.env.NEXT_PUBLIC_PLATFORM_DOMAIN || 'lmsplatform.com'
const PLATFORM_DOMAIN = PLATFORM_DOMAIN_RAW.split(':')[0] // e.g. "lvh.me" from "lvh.me:3000"

// Domains that are the platform itself (not tenant subdomains)
const PLATFORM_HOSTS = [
  'localhost',
  '127.0.0.1',
  PLATFORM_DOMAIN,
]

// Create i18n middleware
const intlMiddleware = createIntlMiddleware({
  locales,
  defaultLocale,
  localePrefix: 'always',
})

/**
 * Extract tenant slug from subdomain.
 * e.g. "school.lmsplatform.com" -> "school"
 * e.g. "school.lvh.me:3000" -> "school"
 * Returns null if on the platform root domain or localhost without subdomain.
 */
function getTenantSlugFromHost(host: string): string | null {
  const hostname = host.split(':')[0] // Remove port

  // Skip if it's a platform host without subdomain
  if (PLATFORM_HOSTS.some(h => hostname === h)) {
    return null
  }

  // Check for subdomain pattern: slug.platform.com
  if (hostname.endsWith(`.${PLATFORM_DOMAIN}`)) {
    const slug = hostname.replace(`.${PLATFORM_DOMAIN}`, '')
    if (slug && !slug.includes('.')) {
      return slug
    }
  }

  return null
}

/**
 * A host that is neither the platform nor a platform subdomain is a candidate
 * custom domain (tenants.domain), e.g. "academia.guille.tech".
 */
function getCustomDomainFromHost(host: string): string | null {
  const hostname = host.split(':')[0].toLowerCase()
  if (!hostname || PLATFORM_HOSTS.includes(hostname)) return null
  if (hostname.endsWith(`.${PLATFORM_DOMAIN}`)) return null
  // Local dev hosts (lvh.me, *.localhost) are never custom domains.
  if (hostname === 'lvh.me' || hostname.endsWith('.lvh.me') || hostname.endsWith('.localhost')) return null
  return hostname
}

/**
 * Build an absolute redirect URL using the PUBLIC host + scheme.
 *
 * Behind Cloudflare → Traefik, the Next.js server receives requests on the
 * internal container port (3000), so `request.url` / `request.nextUrl` carry
 * `:3000`. Constructing redirects from those leaks `host:3000` into the browser
 * (e.g. `acme.preciopana.com:3000/auth/login`), which then fails because port
 * 3000 isn't exposed through Cloudflare. Always derive host AND port from the
 * `Host` header (the authority the browser actually used: port-less in
 * production, `:3005`-style in local dev) and the scheme from
 * `x-forwarded-proto`.
 */
/**
 * The host:port the browser actually dialed.
 *
 * `Host` is right for every request the browser sends. It is wrong for the one
 * request Next makes on its own: when a Server Action calls `redirect()`, Next
 * renders the target page inline through an internal fetch that carries
 * `Host: localhost:<port>` and keeps the real authority in `x-forwarded-host`.
 * Resolving the tenant from `Host` there lands every tenant-subdomain action
 * redirect on the DEFAULT tenant, where the caller is not a member, so the
 * teacher who just saved a grade was bounced to /join-school (#674). Behind
 * Cloudflare → Traefik both headers name the public domain, so preferring
 * `x-forwarded-host` changes nothing in production.
 */
function requestAuthority(request: NextRequest): string {
  return request.headers.get('x-forwarded-host') || request.headers.get('host') || ''
}

function publicRedirectUrl(request: NextRequest, path: string): URL {
  const url = new URL(path, request.url)
  const forwardedProto = request.headers.get('x-forwarded-proto')
  const hostHeader = requestAuthority(request) || url.host

  // The Host header is the exact authority the browser dialed, so it is the
  // only host:port a redirect can safely send it back to. Behind
  // Cloudflare → Traefik it is port-less (the public domain); in local dev it
  // carries the real port (e.g. acme.lvh.me:3005). Trust it verbatim.
  // `x-forwarded-proto` cannot distinguish the two — Next dev sets it on every
  // request — so it is only used for the scheme, never to decide on the port.
  // Set hostname/port separately: the WHATWG URL host setter keeps the old
  // port when the new value has none, so a port-less Host header would
  // otherwise leak request.url's internal container port into the redirect.
  const [hostname, port = ''] = hostHeader.split(':')
  url.hostname = hostname
  url.port = port
  if (forwardedProto) {
    url.protocol = forwardedProto + ':'
  }
  return url
}

export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Internal identity headers are written by this proxy only. A caller-supplied
  // value would otherwise survive to server code on every path that never
  // reaches the verified `set` below (public pages, /api/*): getCurrentUserId()
  // and isSuperAdmin() read x-user-id, so a forged one is an impersonation.
  // Strip first, re-set after verification.
  request.headers.delete('x-user-id')
  request.headers.delete('x-tenant-id')

  if (pathname.startsWith('/_next')) {
    return NextResponse.next()
  }

  // --- OAuth well-known metadata (RFC 9728) ---
  // MCP clients (claude.ai custom connectors, Claude Desktop) fetch
  // /.well-known/oauth-protected-resource/api/mcp to discover the auth server.
  // Supabase's OAuth 2.1 server IS the authorization server (it hosts
  // /authorize, /token, /register and DCR) — we only advertise it here.
  // Must return JSON before intl middleware adds locale prefix.
  if (pathname.startsWith('/.well-known/')) {
    if (pathname.startsWith('/.well-known/oauth-protected-resource')) {
      const proto = request.headers.get('x-forwarded-proto') || 'https'
      const reqHost = request.headers.get('host') || 'localhost:3000'
      const supabaseIssuer = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`

      return new NextResponse(JSON.stringify({
        resource: `${proto}://${reqHost}/api/mcp`,
        authorization_servers: [supabaseIssuer],
        scopes_supported: ['openid', 'profile', 'email'],
        bearer_methods_supported: ['header'],
        resource_name: 'LMS MCP Server',
      }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'public, max-age=3600',
          'access-control-allow-origin': '*',
        },
      })
    }
    if (pathname.startsWith('/.well-known/oauth-authorization-server') ||
        pathname.startsWith('/.well-known/openid-configuration')) {
      // Legacy-client fallback (pre-RFC 9728 discovery): serve the REAL
      // authorization-server metadata from Supabase, verbatim.
      const supabaseIssuer = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`
      try {
        const upstream = await fetch(
          `${supabaseIssuer}/.well-known/oauth-authorization-server`,
          { next: { revalidate: 3600 } }
        )
        if (!upstream.ok) throw new Error(`upstream ${upstream.status}`)
        const body = await upstream.text()
        return new NextResponse(body, {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'public, max-age=3600',
            'access-control-allow-origin': '*',
          },
        })
      } catch {
        return NextResponse.json(
          { error: 'server_error', error_description: 'Failed to fetch authorization server metadata' },
          { status: 502 }
        )
      }
    }
    // Other .well-known paths — pass through without intl
    return NextResponse.next()
  }

  // --- Tenant Resolution (runs for ALL routes including /api) ---
  const host = requestAuthority(request)
  const customDomain = getCustomDomainFromHost(host)
  const tenantSlug = (customDomain ? null : getTenantSlugFromHost(host))
    // Dev override only — a caller-supplied header must never steer tenant
    // resolution once this is a real deployment (e.g. the platform's own
    // apex domain in production, where getTenantSlugFromHost returns null).
    || (process.env.NODE_ENV !== 'production' ? request.headers.get('x-tenant-slug') : null)
  let tenantId = DEFAULT_TENANT_ID

  if (tenantSlug || customDomain) {
    const lookupKey = customDomain ? `domain:${customDomain}` : tenantSlug!
    let tenant = getCachedTenantLookup(lookupKey)

    if (tenant === undefined) {
      // Look up tenant by slug using service client (no auth needed)
      const supabaseLookup = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY!,
        {
          cookies: {
            getAll() { return request.cookies.getAll() },
            setAll() { /* not needed for lookup */ },
          },
        }
      )
      const { data, error } = await supabaseLookup
        .from('tenants')
        .select('id, status')
        .eq(customDomain ? 'domain' : 'slug', customDomain ?? tenantSlug!)
        .eq('status', 'active')
        .maybeSingle()

      tenant = data ?? null
      // Only cache a real answer: a failed lookup (DB down, network) must not
      // pin "unknown tenant" for the whole TTL once the DB is back.
      if (!error) setCachedTenantLookup(lookupKey, tenant)
    }

    if (!tenant) {
      // Invalid tenant slug - redirect to platform root (skip for API routes)
      if (pathname.startsWith('/api')) {
        return NextResponse.json({ error: 'Invalid tenant' }, { status: 404 })
      }
      // Redirect to the platform ROOT domain (strip the tenant subdomain).
      // publicRedirectUrl gives us the correct scheme + (dev) port from the
      // current request; we only swap the hostname to the bare platform domain.
      const platformUrl = publicRedirectUrl(request, '/')
      platformUrl.hostname = (process.env.NEXT_PUBLIC_PLATFORM_DOMAIN || request.headers.get('host') || 'localhost:3000').split(':')[0]
      return NextResponse.redirect(platformUrl)
    }
    tenantId = tenant.id
  }

  // --- View as student: read-only, see lib/view-as/proxy-guard.ts ---
  const viewAs = viewAsVerdict(request, tenantId)
  if (viewAs.kind === 'block') {
    return NextResponse.json({ success: false, error: 'Read-only: you are viewing as a student' }, { status: 403 })
  }
  if (viewAs.kind === 'redirect') {
    const target = viewAs.to === 'exit' ? VIEW_AS_EXIT_PATH : '/dashboard/student'
    return NextResponse.redirect(publicRedirectUrl(request, target))
  }
  if (viewAs.kind === 'exit-route') {
    request.headers.set('x-tenant-id', tenantId)
    return NextResponse.next({ request })
  }

  // For API routes and root SEO files (robots/sitemap live outside the locale
  // tree and must not be locale-redirected): set tenant header and pass through
  // (no intl/auth guards)
  if (pathname.startsWith('/api') || pathname === '/robots.txt' || pathname === '/sitemap.xml') {
    request.headers.set('x-tenant-id', tenantId)
    if (pathname === '/api/community/new-posts' || pathname === '/api/community/blocked-members') {
      // These reads reuse the same user-header-based access gates as the pages.
      // API requests normally skip session validation; never trust a caller's header.
      request.headers.delete('x-user-id')
      const { response: sessionResponse, user } = await updateSession(request)
      if (user) request.headers.set('x-user-id', user.id)
      let isMember = false
      if (user) {
        const supabase = createServerClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY!,
          { cookies: { getAll: () => request.cookies.getAll(), setAll: () => {} } },
        )
        const { data, error } = await supabase.from('tenant_users').select('id')
          .eq('user_id', user.id).eq('tenant_id', tenantId).eq('status', 'active').maybeSingle()
        isMember = !error && !!data
      }
      const response = user
        ? isMember
          ? NextResponse.next({ request })
          : NextResponse.json({ success: false, error: 'Access denied' }, { status: 403 })
        : NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 })
      sessionResponse.cookies.getAll().forEach((cookie) => response.cookies.set(cookie))
      response.headers.set('x-tenant-id', tenantId)
      response.headers.set('Cache-Control', 'private, no-store')
      return response
    }
    const response = NextResponse.next({ request })
    response.headers.set('x-tenant-id', tenantId)
    return response
  }

  // --- Inject tenant ID into request headers so server components can read it ---
  request.headers.set('x-tenant-id', tenantId)

  // --- Real 404 for dead challenge links (a page-level notFound() is a soft 404 under loading.tsx) ---
  const challengeNotFound = await guardChallengePath({
    request,
    pathname,
    tenantId,
    locales,
    defaultLocale,
    supabaseUrl: SUPABASE_URL,
    serviceKey: SUPABASE_SERVICE_ROLE_KEY,
  })
  if (challengeNotFound) return challengeNotFound

  // --- Intl Middleware ---
  const intlResponse = intlMiddleware(request)

  if (intlResponse.headers.get('x-middleware-rewrite')) {
    // It's a rewrite, continue
  } else if (intlResponse.status >= 300 && intlResponse.status < 400) {
    return intlResponse
  }

  // --- Path normalization ---
  const segments = pathname.split('/')
  const locale = segments[1]
  const hasValidLocale = (locales as readonly string[]).includes(locale)

  // --- Guarantee a locale prefix before any auth / membership logic ---
  // Server Actions and RSC navigations can reach the middleware on a locale-less
  // URL — the codebase convention is `redirect('/dashboard/...')` (no locale).
  // With localePrefix 'always', next-intl REWRITES those (not redirects) to keep
  // the RSC payload intact, so they fall through to the guards below with
  // `segments[1]` being a route segment (e.g. "dashboard"), not a locale. That made
  // the membership guard run on a malformed path and build the join-school URL from
  // a garbage locale — briefly bouncing valid members to /join-school (#282, #287).
  // Force the canonical localized URL so every downstream check sees a well-formed
  // path. /api, /.well-known and /monitoring already returned above, so this only
  // touches real app routes.
  if (!hasValidLocale) {
    // Preserve the visitor's active locale (next-intl's NEXT_LOCALE cookie),
    // falling back to the default — so a Spanish user isn't flipped to English
    // after a locale-less server-action redirect.
    const cookieLocale = request.cookies.get('NEXT_LOCALE')?.value
    const targetLocale = cookieLocale && (locales as readonly string[]).includes(cookieLocale) ? cookieLocale : defaultLocale
    const localizedUrl = publicRedirectUrl(request, `/${targetLocale}${pathname}`)
    localizedUrl.search = request.nextUrl.search
    return NextResponse.redirect(localizedUrl)
  }

  const cleanPath = hasValidLocale
    ? `/${segments.slice(2).join('/')}`
    : pathname
  const normalizedPath = cleanPath === '' ? '/' : cleanPath

  // Which paths need a session.
  //
  // This used to be the other way round: an allow-list of public routes, with
  // everything else treated as protected. That made a typo'd URL a login wall
  // for a logged-out visitor and a `/join-school` bounce for a logged-in one,
  // instead of a 404 — and it meant every new public page had to remember to
  // add itself here (`/products` did not, #719). The protected set is small,
  // closed and rarely changes, so listing it instead is both safer to reason
  // about and the fix for #728: an unknown path is simply not protected, and
  // falls through to Next's not-found.
  const isProtectedRoute = isProtectedPath(normalizedPath)
  const isPublicRoute = !isProtectedRoute

  // --- Public routes: skip auth entirely when no cookies ---
  intlResponse.headers.set('x-tenant-id', tenantId)
  const hasAuthCookies = request.cookies.getAll().some(c => c.name.startsWith('sb-'))

  if (isPublicRoute && !hasAuthCookies) {
    // Fast path: unauthenticated user on public page — zero auth API calls
    return intlResponse
  }

  // --- Auth session validation (1 auth API call via getUser()) ---
  // Only runs when auth cookies exist (skip for bots, crawlers, unauthenticated visitors)
  const { response: supabaseResponse, user } = await updateSession(request)
  supabaseResponse.headers.set('x-tenant-id', tenantId)

  // Set user ID header so server components can read it without calling getUser() again
  if (user) {
    request.headers.set('x-user-id', user.id)
    intlResponse.headers.set('x-user-id', user.id)
    supabaseResponse.headers.set('x-user-id', user.id)
  }

  // Read JWT claims from the cookie (no network call). `accessTokenFromCookies`
  // understands the `base64-` encoding @supabase/ssr writes; a hand-rolled
  // JSON.parse here used to throw on it and silently default the role.
  let userRole: 'student' | 'teacher' | 'admin' = 'student'
  const cookieAccessToken = user ? accessTokenFromCookies(request.cookies.getAll()) : null
  const cookieClaims = cookieAccessToken ? jwtClaims(cookieAccessToken) : null
  if (cookieClaims) {
    const claimed = (cookieClaims.tenant_role ?? cookieClaims.user_role) as string | undefined
    if (claimed === 'student' || claimed === 'teacher' || claimed === 'admin') userRole = claimed
  }

  // Auth Guards — public routes
  if (isPublicRoute) {
    if (user && (normalizedPath.startsWith('/auth/login') || normalizedPath.startsWith('/auth/sign-up'))) {
      const dashboardUrl = publicRedirectUrl(request, `/${locale}/dashboard/${userRole}`)
      return NextResponse.redirect(dashboardUrl)
    }

    // Copy ALL Set-Cookie headers from supabaseResponse to intlResponse.
    // headers.get('set-cookie') only returns the first header — use getSetCookie()
    // to get all of them. This is critical when clearing multiple sb-* cookies
    // (e.g., auth token + chunked tokens) to stop the client-side refresh loop.
    const setCookieHeaders = supabaseResponse.headers.getSetCookie()
    for (const cookie of setCookieHeaders) {
      intlResponse.headers.append('set-cookie', cookie)
    }
    return intlResponse
  }

  // Protected Routes
  if (!user) {
    const redirectUrl = publicRedirectUrl(request, `/${locale}/auth/login`)
    // Keep the query string so purchase/enroll intent survives login
    // (e.g. /checkout?courseId=42). Login form validates via getSafeNextPath.
    redirectUrl.searchParams.set('redirectTo', normalizedPath + request.nextUrl.search)
    return NextResponse.redirect(redirectUrl)
  }

  // Supabase client for DB queries (tenant_users check) — no auth API calls
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet) {
          const cookieDomain = cookieDomainForHost(host)
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, {
              ...options,
              ...(cookieDomain ? { domain: cookieDomain } : {}),
            })
          )
        },
      },
    }
  )

  // Check if user is a member of the current tenant and get their tenant role
  if (!normalizedPath.startsWith('/join-school')) {
    const { data: membership } = await supabase
      .from('tenant_users')
      .select('id, role')
      .eq('user_id', user.id)
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      .single()

    if (!membership) {
      const joinUrl = publicRedirectUrl(request, `/${locale}/join-school`)
      // A banned user is not a non-member to bounce around (#892): the join page
      // itself renders the "you were removed" notice and offers no way back in.
      // Send them there once, with no `next` — they have nowhere to continue to.
      const { data: banned } = await supabase
        .from('tenant_users')
        .select('id')
        .eq('user_id', user.id)
        .eq('tenant_id', tenantId)
        .eq('status', 'banned')
        .maybeSingle()
      if (banned) {
        return NextResponse.redirect(joinUrl)
      }
      // Keep the destination so a purchase or enroll intent survives the join
      // step (#684): a first-time visitor who clicked a paid CTA arrives here
      // as a member of no school, and without `next` the join form could only
      // send them to an empty dashboard. Sanitised again by the join page and
      // form; skipped for `/` so the plain case keeps a clean URL.
      const intended = getSafeNextPath(normalizedPath + request.nextUrl.search, '/')
      if (intended !== '/') {
        joinUrl.searchParams.set('next', intended)
      }
      return NextResponse.redirect(joinUrl)
    }

    // Use tenant_users role (authoritative) over JWT claim for routing
    if (membership?.role) {
      userRole = membership.role as 'student' | 'teacher' | 'admin'
    }

    // Sync app_metadata.tenant_id so RLS get_tenant_id() returns the correct value.
    // When JWT tenant_id doesn't match the subdomain, we:
    //   1. Update app_metadata via admin API (so custom_access_token_hook picks it up)
    //   2. Refresh the session so the CURRENT response gets a new JWT with the right tenant_id
    // This costs 2 auth API calls but only runs when there's an actual mismatch.
    //
    // The claim comes from `cookieClaims` above. Until #672 this block re-parsed
    // the cookie as plain JSON, which throws on the `base64-` value
    // @supabase/ssr writes, so the catch below swallowed it and the sync NEVER
    // ran: a member of two schools carried the first school's tenant_id into
    // every RLS read on the second school's subdomain and saw nothing.
    try {
      const jwtTenantId = (cookieClaims?.tenant_id as string | undefined) ?? null

      if (jwtTenantId !== tenantId) {
        // Step 1: Update app_metadata so the hook includes the right tenant_id
        await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${user.id}`, {
          method: 'PUT',
          headers: {
            apikey: SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ app_metadata: { tenant_id: tenantId } }),
        })

        // Step 2: Refresh session so the current response cookies get a JWT
        // with the updated tenant_id. This makes RLS work on the FIRST page load
        // after a tenant switch (not just the second).
        await supabase.auth.refreshSession()
      }
    } catch {
      // Admin update or refresh failed — page will work on next reload
    }
  }

  // Super admin platform guard — /platform/* requires super_admins membership
  if (normalizedPath.startsWith('/platform')) {
    const isSA = await checkSuperAdmin(user.id)
    if (!isSA) {
      const loginUrl = publicRedirectUrl(request, `/${locale}/auth/login`)
      return NextResponse.redirect(loginUrl)
    }
    // Allow super admin through — bypass tenant membership checks
    const finalPlatformResponse = intlResponse
    for (const cookie of supabaseResponse.headers.getSetCookie()) {
      finalPlatformResponse.headers.append('set-cookie', cookie)
    }
    finalPlatformResponse.headers.set('x-tenant-id', tenantId)
    return finalPlatformResponse
  }

  // Role Checks
  if (normalizedPath.startsWith('/dashboard/student') && userRole !== 'student') {
    return NextResponse.redirect(publicRedirectUrl(request, `/${locale}/dashboard/${userRole}`))
  }
  if (normalizedPath.startsWith('/dashboard/teacher') && userRole !== 'teacher' && userRole !== 'admin') {
    return NextResponse.redirect(publicRedirectUrl(request, `/${locale}/dashboard/${userRole}`))
  }
  if (normalizedPath.startsWith('/dashboard/admin') && userRole !== 'admin') {
    return NextResponse.redirect(publicRedirectUrl(request, `/${locale}/dashboard/${userRole}`))
  }
  if (normalizedPath === '/dashboard') {
    return NextResponse.redirect(publicRedirectUrl(request, `/${locale}/dashboard/${userRole}`))
  }

  // Allow access — copy ALL Set-Cookie headers (not just the first one)
  // so refreshed JWT tokens from tenant sync are fully propagated.
  const finalResponse = intlResponse
  for (const cookie of supabaseResponse.headers.getSetCookie()) {
    finalResponse.headers.append('set-cookie', cookie)
  }

  return finalResponse
}

export const config = {
  matcher: [
    // `api/op/` is the OpenPanel first-party proxy (app/api/op/[...path]).
    // Two things about the spelling, both load-bearing:
    //   - The alternatives are anchored right after the leading slash, so the
    //     exclusion must be the full prefix `api/op/`; a bare `op` would only
    //     exclude paths literally starting with `/op`.
    //   - The trailing slash is the word boundary. Without it the prefix also
    //     swallows `/api/openai*`, silently exempting unrelated routes from
    //     tenant and auth checks.
    // Omitting the entry entirely means every analytics beacon gets
    // tenant/auth-checked and 307s to /join-school — which presents as
    // "no data", not as an error.
    // Font extensions are excluded too: /fonts/kit/*.ttf (the brand-kit
    // heading font, issue #765) is a plain public/ asset with no [locale]
    // route, so without this it gets swept into next-intl's locale redirect
    // and 404s — silently dropping to the CSS fallback typeface everywhere
    // it's linked via @font-face (lib/certificate-generator.ts).
    '/((?!_next/static|_next/image|favicon.ico|monitoring|api/op/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ttf|woff|woff2)$).*)',
    '/.well-known/:path*',
  ],
}
