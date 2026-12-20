import { NextResponse, type NextRequest } from 'next/server'
import { canAccess, roleMeta } from '@/lib/auth/roles'
import { SESSION_COOKIE, verifySession } from '@/lib/auth/session'

// Auth is enforced by default. Only a non-production build with AUTH_ENFORCED=false skips it.
export async function proxy(req: NextRequest) {
  if (process.env.NODE_ENV !== 'production' && process.env.AUTH_ENFORCED === 'false') return NextResponse.next()
  const { pathname, search } = req.nextUrl
  // API routes authenticate themselves (HMAC signatures, API keys, CRON_SECRET) — never behind the login wall.
  if (pathname === '/login' || pathname.startsWith('/api/')) return NextResponse.next()

  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value)
  if (!session) {
    const url = new URL('/login', req.url)
    if (pathname !== '/') url.searchParams.set('next', pathname + search)
    return NextResponse.redirect(url)
  }
  if (!canAccess(session.role, pathname)) return NextResponse.redirect(new URL(roleMeta[session.role].home, req.url))
  return NextResponse.next()
}

// Static assets (logo, icons, fonts) must load on the sign-in page, before anyone is signed in.
export const config = { matcher: ['/((?!_next/static|_next/image|brand/|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|gif|webp|ico|woff2?)$).*)'] }
