import { requireApiKey } from '../../../../_lib/auth'
import { handoverConversation } from '../../../../_lib/handlers/api'
import { fail, idParam, json, safe, validate } from '../../../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Chatbot handover: the existing chatbot answered first; a person takes over in the shared inbox. Scope inbox:write.
export const POST = safe('v1/conversations/[id]/handover', async (req, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await requireApiKey(req, 'inbox:write')
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  return (await handoverConversation(auth.db, id.data)) ? json({ ok: true }) : fail(404, 'conversation not found')
})
