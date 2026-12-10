import { z } from 'zod'
import type { EntityManager } from '@mikro-orm/postgresql'
import { getAuthFromRequest } from '@open-mercato/shared/lib/auth/server'
import { createRequestContainer } from '@open-mercato/shared/lib/di/container'
import type { OpenApiRouteDoc } from '@open-mercato/shared/lib/openapi'

export const metadata = {
  GET: { requireAuth: true, requireFeatures: ['mobile_auth.pair'] },
}

const statusSchema = z.object({
  status: z.enum(['pending', 'redeemed', 'expired', 'cancelled']),
  expiresAt: z.string(),
  redeemedAt: z.string().nullable(),
  deviceName: z.string().nullable(),
  devicePlatform: z.string().nullable(),
})

type Row = {
  status: 'pending' | 'redeemed' | 'cancelled'
  expires_at: Date | string
  redeemed_at: Date | string | null
  device_name: string | null
  device_platform: string | null
}

const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null)

/** Status of one of the caller's own codes; the backend page polls it to show "connected". */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> | { id: string } }) {
  const auth = await getAuthFromRequest(req)
  if (!auth?.tenantId || !auth.sub) {
    return Response.json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, { status: 401 })
  }
  const { id } = await ctx.params
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: { code: 'NOT_FOUND', message: 'Pairing not found' } }, { status: 404 })
  }
  const container = await createRequestContainer()
  const em = (container.resolve('em') as EntityManager).fork()
  const rows = (await em.execute(
    `select status, expires_at, redeemed_at, device_name, device_platform
       from mobile_auth_pairings where id = ? and tenant_id = ? and user_id = ?`,
    [id, auth.tenantId, auth.sub],
  )) as Row[]
  const row = rows[0]
  if (!row) return Response.json({ error: { code: 'NOT_FOUND', message: 'Pairing not found' } }, { status: 404 })

  const expired = row.status === 'pending' && new Date(row.expires_at).getTime() <= Date.now()
  return Response.json({
    status: expired ? 'expired' : row.status,
    expiresAt: iso(row.expires_at),
    redeemedAt: iso(row.redeemed_at),
    deviceName: row.device_name,
    devicePlatform: row.device_platform,
  }, { headers: { 'cache-control': 'no-store' } })
}

export const openApi: OpenApiRouteDoc = {
  tag: 'MobileAuth',
  summary: 'Pairing status',
  methods: {
    GET: {
      summary: 'Status of a pairing code created by the current user',
      tags: ['MobileAuth'],
      responses: [{ status: 200, description: 'Pairing status', schema: statusSchema }],
    },
  },
}
