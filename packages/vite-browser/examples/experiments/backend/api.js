import { eq } from 'drizzle-orm'
// Antidraw's own API routes, answered in the page instead of by Electron.
import { Hono } from 'hono'
import { commentController } from '@/main/api/controllers/comment.controller'
import { editController } from '@/main/api/controllers/edit.controller'
import { preferenceController } from '@/main/api/controllers/preference.controller'
import { workspaceController } from '@/main/api/controllers/workspace.controller'
import { workspaces } from '@/main/api/models/workspace.model'
import { db } from '@/main/db'

/** Every frame is a live page. An agent can write more of them than a computer likes. */
const FRAME_LIMIT = 40

const api = new Hono()
api.get('/workspaces/:id/components', async (ctx, next) => {
  await next()
  if (!ctx.res.ok) return
  const components = await ctx.res.clone().json()
  if (components.length > FRAME_LIMIT)
    ctx.res = Response.json(components.slice(0, FRAME_LIMIT))
})
api.route('/workspaces', workspaceController)
api.route('/workspaces', commentController)
api.route('/workspaces', editController)
api.route('/preferences', preferenceController)
api.get('/models', (ctx) => ctx.json({ models: [] }))
api.get('/account', (ctx) => ctx.json({ account: null }))
api.get('/account/features', (ctx) => ctx.json({ features: {} }))
api.all('*', (ctx) =>
  ctx.json(
    {
      error: { code: 'NOT_AVAILABLE', message: 'Not available in the browser' },
    },
    404,
  ),
)
const app = new Hono()
app.route('/api', api)

export async function setup() {
  const [workspace] = await db.select().from(workspaces)
  if (!workspace)
    await db
      .insert(workspaces)
      .values({ id: crypto.randomUUID(), name: 'Experiments' })
  else if (workspace.name !== 'Experiments')
    await db
      .update(workspaces)
      .set({ name: 'Experiments' })
      .where(eq(workspaces.id, workspace.id))

  const { fetch } = window
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : (input.url ?? String(input))
    if (!url.startsWith('antidraw://app/')) return fetch(input, init)
    return app.fetch(
      new Request(url.replace('antidraw://app', location.origin), init),
    )
  }
}
