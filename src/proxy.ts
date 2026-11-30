import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { decrypt, SESSION_COOKIE } from '@/lib/session';

// NOTE: this proxy is only a convenience redirect to /login. It is NOT the
// security boundary — every page, Server Action and Route Handler re-checks
// the session, role and tenant itself (see src/lib/auth-guard.ts).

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
  '/sw.js',
  '/icons/',
];

function isSelfAuthenticated(pathname: string): boolean {
  return SELF_AUTHENTICATED_PREFIXES.some((p) =>
    p.endsWith('/') ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`) || pathname.startsWith(`${p}.`),
  );
}

export default async function proxy(request: NextRequest) {
  if (isSelfAuthenticated(request.nextUrl.pathname)) {
    return NextResponse.next();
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
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // If valid session and trying to access login page
  if (payload && isLoginPage) {
    return NextResponse.redirect(new URL('/', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
