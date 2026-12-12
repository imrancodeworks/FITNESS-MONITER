import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { decrypt, SESSION_COOKIE } from '@/backend/session';
import { PLATFORM_ADMIN_COOKIE, verifyPlatformToken } from '@/backend/platform-session';
import { platformPerimeterAllows } from '@/backend/platform-perimeter';

// NOTE: this proxy is only a convenience redirect to /login. It is NOT the
// security boundary — every page, Server Action and Route Handler re-checks
// the session, role and tenant itself (see src/backend/auth-guard.ts).

// Routes that authenticate themselves and must never be redirected to /login:
//  - signed member links: receipts (/r/), tap-to-pay (/p/), kiosk check-in (/checkin/)
//  - public lead / rate-card landing: (/join/)
//  - public biometric check-in: (/api/webauthn/)
//  - cron workers (Bearer CRON_SECRET)
//  - biometric devices (ADMS /iclock, registered serial + optional IP lock)
//  - LAN bridge agents (/api/hardware, per-device API key)
//  - kiosk scan submissions (signed, short-lived kiosk session)
const SELF_AUTHENTICATED_PREFIXES = [
  '/r/',
  '/p/',
  '/checkin/',
  '/join/',
  '/subscription-paused',
  '/api/webauthn/',
  '/api/cron/',
  '/iclock',
  '/adms/',
  '/api/iclock',
  '/api/hardware/',
  '/api/kiosk/scan',
  '/api/health',
  // Member app (PWA): own OTP / signed-link auth, plus its public assets.
  '/m',
  '/manifest.json',
  '/forgot-password',
  '/sw.js',
  '/icons/',
];

/** Tells the server which page or route is being served (used to pick the company). Overwrites anything a client sent. */
function pass(request: NextRequest) {
  const forwarded = new Headers(request.headers);
  forwarded.set('x-app-pathname', request.nextUrl.pathname);
  forwarded.set('x-app-search', request.nextUrl.search);
  return NextResponse.next({ request: { headers: forwarded } });
}

function isSelfAuthenticated(pathname: string): boolean {
  return SELF_AUTHENTICATED_PREFIXES.some((p) =>
    p.endsWith('/') ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`) || pathname.startsWith(`${p}.`),
  );
}

export default async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (pathname.startsWith('/super-admin')) {
    if (!platformPerimeterAllows(request.headers)) {
      return new NextResponse('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    const isLoginRoute = pathname === '/super-admin/login' || pathname === '/super-admin/api/login' || pathname === '/super-admin/api/login/options';
    if (isLoginRoute) return pass(request);

    // Only the isolated platform cookie is considered here. Gym cookies are not
    // parsed or accepted anywhere under this URL space.
    const platformToken = request.cookies.get(PLATFORM_ADMIN_COOKIE)?.value;
    const validPlatformToken = platformToken ? await verifyPlatformToken(platformToken) : null;
    if (!validPlatformToken) {
      if (pathname.startsWith('/super-admin/api/')) {
        return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
      }
      return NextResponse.redirect(new URL('/super-admin/login', request.url));
    }
    return pass(request);
  }

  if (isSelfAuthenticated(request.nextUrl.pathname)) {
    return pass(request);
  }

  const sessionCookie = request.cookies.get(SESSION_COOKIE)?.value;

  const isLoginPage = request.nextUrl.pathname.startsWith('/login');

  let payload = null;
  if (sessionCookie) {
    try {
      payload = await decrypt(sessionCookie);
    } catch (err) {
      // A missing/weak SESSION_SECRET must fail loudly, not look like "signed out".
      if (err instanceof Error && err.name === 'EnvError') throw err;
      payload = null;
    }
  }

  // If no valid session and trying to access a protected route
  if (!payload && !isLoginPage) {
    // A cookie that no longer verifies means the session (or the demo preview) expired.
    return NextResponse.redirect(new URL(sessionCookie ? '/login?error=SessionExpired' : '/login', request.url));
  }

  // If valid session and trying to access login page
  if (payload && isLoginPage) {
    return NextResponse.redirect(new URL('/', request.url));
  }

  return pass(request);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
