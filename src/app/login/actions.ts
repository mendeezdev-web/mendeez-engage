'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { roleMeta } from '@/lib/auth/roles'
import { safeNext } from '@/lib/auth/redirect'
import { verifyPassword } from '@/lib/auth/password'
import { SESSION_COOKIE, signSession } from '@/lib/auth/session'
import { users } from '@/lib/auth/users'

export interface LoginState { error?: string }

// Best-effort throttle only: this Map lives in one server instance's memory, so it resets on restart
// and is not shared across serverless/multi-instance deployments. Use a shared store (Redis/Supabase) for a hard limit.
const attempts = new Map<string, { n: number; until: number }>()

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get('email') ?? '').trim().toLowerCase()
  const password = String(form.get('password') ?? '')
  if (!email || !password) return { error: 'Enter your email and password.' }

  const rec = attempts.get(email)
  if (rec && rec.n >= 5 && rec.until > Date.now()) return { error: 'Too many attempts. Try again in a few minutes.' }

  const user = users.find((u) => u.email === email)
  const ok = user ? verifyPassword(password, user.salt, user.hash) : false
  if (!user || !ok) {
    attempts.set(email, { n: (rec?.n ?? 0) + 1, until: Date.now() + 5 * 60_000 })
    return { error: 'Incorrect email or password.' }
  }
  attempts.delete(email)

  const token = await signSession({ sub: user.id, name: user.name, email: user.email, role: user.role })
  ;(await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 8 * 3600 })
  redirect(safeNext(String(form.get('next') ?? '')) ?? roleMeta[user.role].home)
}

export async function logout() {
  ;(await cookies()).delete(SESSION_COOKIE)
  redirect('/login')
}
