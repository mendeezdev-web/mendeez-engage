import { PERMISSIONS, audit } from '../../_lib/auth'
import { json, parseJson } from '../../_lib/http'
import { inviteMember, inviteSchema, listTeam } from '@/server/admin/settings'
import { adminRoute } from '../settings/_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = adminRoute('admin/team:list', PERMISSIONS.view, async ({ auth }) => json({ members: await listTeam(auth.db) }))

// Records a team member (an app_users row). It does NOT create a Supabase Auth account and sends no invitation:
// the person can sign in only once an Auth user with the same id exists (pass auth_user_id to link an existing one).
export const POST = adminRoute('admin/team:invite', PERMISSIONS.settings, async ({ req, auth }) => {
  const body = await parseJson(req, inviteSchema)
  if (!body.ok) return body.res
  const { member, linked } = await inviteMember(auth.db, body.data)
  await audit(auth.db, auth.user, 'create', 'team_member', member.id, { email: member.email, role: member.role, linked })
  return json({ member, linked }, 201)
})
