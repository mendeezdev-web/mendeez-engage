'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Activity, BarChart3, FileText, Home, Inbox, Megaphone, Menu, Moon, PanelLeftClose, PanelLeftOpen, Plus, Route, Search, Settings, Sun, Users, type LucideIcon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { logout } from '@/app/login/actions'
import { RouteProgress } from './route-progress'
import { canAccess, can, roleMeta, type Role } from '@/lib/auth/roles'
import { cn } from '@/lib/utils'
import { ChannelPicker } from './channel-picker'
import { Logo } from './logo'
import { NotificationsPopover } from '@/features/settings/NotificationsPopover'
import { campaigns } from '@/data/collections'
import { fmtNum, fmtRs } from '@/lib/format'

interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean; subs?: readonly (readonly [string, string])[] }
interface NavGroup { label?: string; items: NavItem[] }

const groups: NavGroup[] = [
  { items: [{ to: '/', label: 'Home', icon: Home, end: true }] },
  {
    label: 'Engage',
    items: [
      { to: '/campaigns', label: 'Campaigns', icon: Megaphone },
      { to: '/journeys', label: 'Journeys', icon: Route },
      { to: '/templates', label: 'Templates', icon: FileText },
      { to: '/inbox', label: 'Inbox', icon: Inbox },
    ],
  },
  {
    label: 'Insights',
    items: [
      { to: '/reports/dashboard', label: 'Reports', icon: BarChart3, subs: [['Dashboard', '/reports/dashboard'], ['Channel report', '/reports/channels'], ['Event analytics', '/reports/events'], ['Funnel analytics', '/reports/funnels']] },
      { to: '/audience/segments', label: 'Audience', icon: Users, subs: [['Segments', '/audience/segments'], ['Customer profiles', '/audience/profiles'], ['Upload customer data', '/audience/upload']] },
      { to: '/events', label: 'Events', icon: Activity },
    ],
  },
  { label: 'Workspace', items: [{ to: '/settings/channels', label: 'Settings', icon: Settings }] },
]

const isActive = (item: NavItem, pathname: string) => (item.end ? pathname === '/' : pathname.startsWith('/' + item.to.split('/')[1]))

export interface ShellUser { name: string; email: string; role: Role }

/** Sidebar navigation, shared by the desktop rail (collapsible) and the mobile sheet. */
function NavList({ items, pathname, collapsed = false, large = false, onNavigate }: { items: NavGroup[]; pathname: string; collapsed?: boolean; large?: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex-1 space-y-4 overflow-y-auto p-2">
      {items.map((g, gi) => (
        <div key={g.label ?? gi} className="space-y-0.5">
          {g.label && !collapsed && <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">{g.label}</p>}
          {g.label && collapsed && gi > 0 && <Separator className="mx-2 my-2 w-auto" />}
          {g.items.map((item) => {
            const active = isActive(item, pathname)
            const link = (
              <Link
                href={item.to}
                aria-current={active && !item.subs ? 'page' : undefined}
                aria-label={collapsed ? item.label : undefined}
                onClick={onNavigate}
                className={cn(
                  'relative flex items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  large ? 'h-11' : 'h-9',
                  collapsed && 'justify-center px-0',
                  active ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-sidebar-primary' : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
                )}
              >
                <item.icon className="size-4 shrink-0" aria-hidden />
                {!collapsed && item.label}
              </Link>
            )
            return (
              <div key={item.label}>
                {collapsed ? (
                  <Tooltip>
                    <TooltipTrigger render={link} />
                    <TooltipContent side="right">{item.label}</TooltipContent>
                  </Tooltip>
                ) : link}
                {item.subs && active && !collapsed && (
                  <ul className="mt-0.5 mb-1 ml-5 space-y-0.5 border-l pl-2">
                    {item.subs.map(([l, to]) => (
                      <li key={to}>
                        <Link
                          href={to}
                          aria-current={pathname === to ? 'page' : undefined}
                          onClick={onNavigate}
                          className={cn('flex items-center rounded-md px-2 text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50', large ? 'h-10' : 'h-8', pathname === to ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
                        >
                          {l}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <Button variant="ghost" size="icon" aria-label="Switch between light and dark theme" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>
      <Sun className="size-4 dark:hidden" aria-hidden />
      <Moon className="hidden size-4 dark:block" aria-hidden />
    </Button>
  )
}

// Totals across all campaigns; the summary is hidden until there is something to report.
const totals = campaigns.reduce((t, c) => ({ revenue: t.revenue + c.revenue, conversions: t.conversions + c.conversions }), { revenue: 0, conversions: 0 })
const summary = campaigns.length > 0 ? totals : null

export function AppShell({ children, user }: { children: ReactNode; user?: ShellUser | null }) {
  const pathname = usePathname()
  const router = useRouter()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [mod, setMod] = useState('Ctrl')

  // Persisted sidebar state and keyboard shortcut are read after mount (never during render).
  useEffect(() => {
    setCollapsed(localStorage.getItem('mendeez.sidebar') === 'collapsed')
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setMod('⌘')
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const toggleCollapsed = useCallback(() => {
    setCollapsed((c) => {
      localStorage.setItem('mendeez.sidebar', c ? 'expanded' : 'collapsed')
      return !c
    })
  }, [])

  const visible = groups
    .map((g) => ({ ...g, items: user ? g.items.filter((i) => canAccess(user.role, i.to)) : g.items }))
    .filter((g) => g.items.length > 0)
  const initials = user ? user.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase() : 'SM'
  const pages = visible.flatMap((g) => g.items.flatMap((i) => (i.subs ? i.subs.map(([l, to]) => ({ label: `${i.label}: ${l}`, to })) : [{ label: i.label, to: i.to }])))

  return (
    <div className="flex h-screen bg-background text-foreground">
      <a href="#main" className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>

      <aside className={cn('hidden shrink-0 flex-col border-r bg-sidebar md:flex', collapsed ? 'w-14' : 'w-60')}>
        <div className={cn('flex h-14 shrink-0 items-center border-b', collapsed ? 'justify-center' : 'justify-between pr-2 pl-4')}>
          {!collapsed && (
            <Link href="/" aria-label="Mendeez Engage home" className="flex items-center gap-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              <Logo height={14} />
            </Link>
          )}
          <Button variant="ghost" size="icon" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}>
            {collapsed ? <PanelLeftOpen className="size-4" aria-hidden /> : <PanelLeftClose className="size-4" aria-hidden />}
          </Button>
        </div>
        <NavList items={visible} pathname={pathname} collapsed={collapsed} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4 md:gap-3 md:px-6">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger render={<Button variant="ghost" size="icon-lg" className="size-11 md:hidden" aria-label="Open navigation" />}>
              <Menu className="size-5" aria-hidden />
            </SheetTrigger>
            <SheetContent side="left" className="w-72 gap-0 p-0 sm:max-w-72">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <SheetDescription className="sr-only">Go to a section of Mendeez Engage</SheetDescription>
              <div className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
                <Logo height={14} />
                <span className="text-sm text-muted-foreground">Engage</span>
              </div>
              <NavList items={visible} pathname={pathname} large onNavigate={() => setMobileOpen(false)} />
            </SheetContent>
          </Sheet>

          {(!user || can(user.role, 'campaigns.draft')) && <ChannelPicker trigger={<Button><Plus className="size-4" aria-hidden /> Create new</Button>} />}

          <Button variant="outline" className="hidden w-60 justify-between font-normal text-muted-foreground lg:flex" onClick={() => setPaletteOpen(true)} aria-label="Search pages">
            <span className="flex items-center gap-2"><Search className="size-4" aria-hidden /> Search pages</span>
            <kbd className="rounded-sm border bg-muted px-1.5 py-0.5 font-sans text-xs text-muted-foreground">{mod} K</kbd>
          </Button>
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setPaletteOpen(true)} aria-label="Search pages"><Search className="size-4" aria-hidden /></Button>

          <div className="ml-auto flex items-center gap-2 text-sm md:gap-3">
            {summary && (
              <>
                <div className="hidden text-muted-foreground xl:block">
                  Campaigns: <span className="font-medium text-foreground tabular-nums">{fmtRs(summary.revenue)}</span> revenue · <span className="font-medium text-foreground tabular-nums">{fmtNum(summary.conversions)}</span> conversions
                </div>
                <Separator orientation="vertical" className="hidden h-5 xl:block" />
              </>
            )}
            <ThemeToggle />
            <NotificationsPopover />
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="rounded-full" aria-label="User menu" />}>
                <Avatar className="size-8"><AvatarFallback>{initials}</AvatarFallback></Avatar>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {user && (
                  <>
                    <div className="px-2 py-1.5">
                      <p className="text-sm font-medium">{user.name}</p>
                      <p className="text-xs text-muted-foreground">{user.email}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{roleMeta[user.role].label}</p>
                    </div>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuGroup>
                  {user ? (
                    <form action={logout}><DropdownMenuItem render={<button type="submit" className="w-full" />}>Sign out</DropdownMenuItem></form>
                  ) : (
                    <DropdownMenuItem render={<Link href="/login" />}>Sign in</DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main key={pathname} id="main" tabIndex={-1} className="flex-1 overflow-y-auto p-6 outline-none">{children}</main>
      </div>

      <RouteProgress />
      <CommandDialog open={paletteOpen} onOpenChange={setPaletteOpen} title="Search pages" description="Type a page name and press Enter to open it.">
        <Command>
          <CommandInput placeholder="Search pages" />
          <CommandList>
            <CommandEmpty>No page matches your search.</CommandEmpty>
            <CommandGroup heading="Pages">
              {pages.map((p) => (
                <CommandItem key={p.to} value={p.label} onSelect={() => { setPaletteOpen(false); router.push(p.to) }}>{p.label}</CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </div>
  )
}
