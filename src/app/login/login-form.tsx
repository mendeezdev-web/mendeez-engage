'use client'

import { useActionState, useRef, useState } from 'react'
import { AlertCircle, Eye, EyeOff, Loader2, TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { login, type LoginState } from './actions'

export function LoginForm({ next, demo }: { next?: string; demo: { email: string; role: string }[] }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {})
  const [show, setShow] = useState(false)
  const [email, setEmail] = useState('')
  const [caps, setCaps] = useState(false)
  const password = useRef<HTMLInputElement>(null)

  return (
    <form action={action} className="space-y-5" noValidate={false}>
      <input type="hidden" name="next" value={next ?? ''} />

      {state.error && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription role="alert">{state.error}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-2">
        <Label htmlFor="email">Work email</Label>
        <Input id="email" name="email" type="email" inputMode="email" autoComplete="username" placeholder="name@mendeez.com" required autoFocus className="h-11" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <div className="relative">
          <Input
            ref={password}
            id="password"
            name="password"
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            required
            className="h-11 pr-11"
            aria-describedby={caps ? 'caps-warning' : undefined}
            onKeyUp={(e) => setCaps(e.getModifierState('CapsLock'))}
            onBlur={() => setCaps(false)}
          />
          <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0 size-11 text-muted-foreground" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow((s) => !s)}>
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </Button>
        </div>
        {caps && (
          <p id="caps-warning" className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <TriangleAlert className="size-3.5" /> Caps Lock is on.
          </p>
        )}
      </div>

      <Button type="submit" className="h-11 w-full text-sm" disabled={pending}>
        {pending ? <><Loader2 className="size-4 animate-spin" /> Signing in</> : 'Sign in'}
      </Button>

      {demo.length > 0 && (
        <details className="group rounded-lg border bg-muted/40 text-sm">
          <summary className="cursor-pointer list-none px-4 py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
            Local demo accounts
            <span className="ml-2 font-normal text-muted-foreground">Development only</span>
          </summary>
          <ul className="divide-y border-t">
            {demo.map((d) => (
              <li key={d.email}>
                <button
                  type="button"
                  onClick={() => { setEmail(d.email); password.current?.focus() }}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                >
                  <span className="font-medium">{d.role}</span>
                  <span className="truncate text-muted-foreground">{d.email}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">Selecting a role fills the email. Enter its password to continue.</p>
        </details>
      )}
    </form>
  )
}
