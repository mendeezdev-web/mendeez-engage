import { AppShell } from '@/components/app/app-shell'
import { getSession } from '@/lib/auth/server'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession()
  return <AppShell user={session && { name: session.name, email: session.email, role: session.role }}>{children}</AppShell>
}
