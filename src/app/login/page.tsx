import { redirect } from 'next/navigation'
import { roleMeta } from '@/lib/auth/roles'
import { getSession } from '@/lib/auth/server'
import { users } from '@/lib/auth/users'
import { Logo } from '@/components/app/logo'
import { LoginForm } from './login-form'

export const metadata = { title: 'Sign in · Mendeez Engage' }

const capabilities = [
  ['Confirm COD orders on WhatsApp', 'before your team approves them in the OMS'],
  ['One profile per customer', 'from Shopify, the website, outlets and the OMS'],
  ['Campaigns and journeys', 'across WhatsApp, SMS, email, push and pop-ups'],
  ['Revenue per message', 'measured for every campaign and journey'],
]

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams
  const session = await getSession()
  if (session) redirect(roleMeta[session.role].home)

  // Demo accounts are listed (emails only) outside production, to pre-fill the form.
  const demo = process.env.NODE_ENV === 'production' ? [] : users.map((u) => ({ email: u.email, role: roleMeta[u.role].label }))

  return (
    <main className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="hidden flex-col justify-between bg-primary p-12 text-primary-foreground lg:flex xl:p-16">
        <Logo variant="white" height={16} />
        <div className="max-w-md space-y-10">
          <h1 className="text-3xl font-semibold leading-tight text-balance xl:text-4xl">Customer messaging and order confirmation for Mendeez.</h1>
          <ul className="space-y-6">
            {capabilities.map(([title, detail]) => (
              <li key={title} className="border-l-2 border-primary-foreground/40 pl-4">
                <p className="font-medium">{title}</p>
                <p className="mt-0.5 text-sm text-primary-foreground/80">{detail}</p>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-sm text-primary-foreground/80">Internal tool. Access is limited to Mendeez staff.</p>
      </aside>

      <section className="flex flex-col bg-background px-6 py-10 sm:px-12">
        <div className="lg:hidden"><Logo height={14} /></div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h2 className="text-2xl font-semibold tracking-tight">Sign in to Mendeez Engage</h2>
          <p className="mt-2 mb-8 text-sm text-muted-foreground">Use your Mendeez work email and password.</p>
          <LoginForm next={next} demo={demo} />
          <p className="mt-8 text-sm text-muted-foreground">
            Forgot your password or need access? Ask an admin. Your role decides which pages you can open.
          </p>
        </div>
        <p className="text-center text-xs text-muted-foreground">Sessions expire after 8 hours. Sign out on shared computers.</p>
      </section>
    </main>
  )
}
