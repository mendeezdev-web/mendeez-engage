// Role model from the requirements ("Users and roles").
export type Role = 'admin' | 'manager' | 'executive' | 'support' | 'viewer'

export const roleMeta: Record<Role, { label: string; description: string; home: string }> = {
  admin: { label: 'Admin', description: 'Everything, including channel setup, users, billing and data export', home: '/' },
  manager: { label: 'Marketing manager', description: 'Create and send campaigns and journeys, approve large sends, see all reports', home: '/' },
  executive: { label: 'Marketing executive', description: 'Create campaigns and journeys as drafts, see reports', home: '/' },
  support: { label: 'Support agent', description: 'Use the shared inbox, view customer profiles, no sending to segments', home: '/inbox' },
  viewer: { label: 'Viewer', description: 'Reports only', home: '/reports/dashboard' },
}

export type Capability =
  | 'campaigns.draft' | 'campaigns.publish' | 'campaigns.approve'
  | 'journeys.draft' | 'journeys.publish'
  | 'segments.edit' | 'data.export' | 'data.upload'
  | 'inbox.use' | 'profiles.view' | 'reports.view'
  | 'settings.manage' | 'users.manage'

const caps: Record<Role, Capability[]> = {
  admin: ['campaigns.draft', 'campaigns.publish', 'campaigns.approve', 'journeys.draft', 'journeys.publish', 'segments.edit', 'data.export', 'data.upload', 'inbox.use', 'profiles.view', 'reports.view', 'settings.manage', 'users.manage'],
  manager: ['campaigns.draft', 'campaigns.publish', 'campaigns.approve', 'journeys.draft', 'journeys.publish', 'segments.edit', 'data.upload', 'inbox.use', 'profiles.view', 'reports.view'],
  executive: ['campaigns.draft', 'journeys.draft', 'segments.edit', 'profiles.view', 'reports.view'],
  support: ['inbox.use', 'profiles.view'],
  viewer: ['reports.view'],
}

export const can = (role: Role | undefined, cap: Capability) => !!role && caps[role].includes(cap)

// Route prefixes each role may open. Longest-prefix match; '/' is matched exactly.
const access: Record<Role, string[]> = {
  admin: ['*'],
  manager: ['/', '/reports', '/audience', '/campaigns', '/journeys', '/templates', '/inbox', '/events'],
  executive: ['/', '/reports', '/audience', '/campaigns', '/journeys', '/templates', '/events'],
  support: ['/inbox', '/audience/profiles'],
  viewer: ['/reports'],
}

export function canAccess(role: Role, pathname: string) {
  const list = access[role]
  if (list.includes('*')) return true
  return list.some((p) => (p === '/' ? pathname === '/' : pathname === p || pathname.startsWith(p + '/')))
}
