import { z } from 'zod'
import QRCode from 'qrcode'
import type { EntityManager } from '@mikro-orm/postgresql'
import { getAuthFromRequest } from '@open-mercato/shared/lib/auth/server'
import { createRequestContainer } from '@open-mercato/shared/lib/di/container'
import type { OpenApiRouteDoc } from '@open-mercato/shared/lib/openapi'
import { buildPairingUri, hashPairingCode, newPairingCode, pairingTtlSeconds, publicServerUrl } from '../../lib/codes'

export const metadata = {
  POST: { requireAuth: true, requireFeatures: ['mobile_auth.pair'] },
}

const responseSchema = z.object({
  id: z.string().uuid(),
  expiresAt: z.string(),
  pairingUri: z.string(),
  qrSvg: z.string(),
})

/**
 * Creates a one-time QR code that logs the caller's phone in as the caller.
 * Earlier unused codes of the same user are cancelled, so only the code on
 * screen works.
 */
export async function POST(req: Request) {
  const auth = await getAuthFromRequest(req)
  if (!auth?.tenantId || !auth.sub) {
    return Response.json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, { status: 401 })
  }
  const container = await createRequestContainer()
  const em = (container.resolve('em') as EntityManager).fork()

  const code = newPairingCode()
  const expiresAt = new Date(Date.now() + pairingTtlSeconds() * 1000)
  const rows = await em.transactional(async (tx) => {
    await tx.execute(
      `update mobile_auth_pairings set status = 'cancelled'
        where tenant_id = ? and user_id = ? and status = 'pending'`,
      [auth.tenantId, auth.sub],
    )
    return (await tx.execute(
      `insert into mobile_auth_pairings (tenant_id, organization_id, user_id, code_hash, expires_at)
       values (?, ?, ?, ?, ?) returning id`,
      [auth.tenantId, auth.orgId ?? null, auth.sub, hashPairingCode(code), expiresAt],
    )) as Array<{ id: string }>
  })

  const pairingUri = buildPairingUri(publicServerUrl(req), code)
  const qrSvg = await QRCode.toString(pairingUri, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 })
  return Response.json({ id: rows[0].id, expiresAt: expiresAt.toISOString(), pairingUri, qrSvg }, {
    status: 201,
    headers: { 'cache-control': 'no-store' },
  })
}

export const openApi: OpenApiRouteDoc = {
  tag: 'MobileAuth',
  summary: 'Create a QR code for logging in a mobile app',
  methods: {
    POST: {
      summary: 'Create a one-time pairing code for the current user',
      tags: ['MobileAuth'],
      responses: [{ status: 201, description: 'Pairing code and its QR code (SVG)', schema: responseSchema }],
    },
  },
}
