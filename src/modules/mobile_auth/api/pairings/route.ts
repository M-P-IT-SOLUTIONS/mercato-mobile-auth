import { z } from 'zod'
import QRCode from 'qrcode'
import type { EntityManager } from '@mikro-orm/postgresql'
import { getAuthFromRequest } from '@open-mercato/shared/lib/auth/server'
import { createRequestContainer } from '@open-mercato/shared/lib/di/container'
import type { OpenApiRouteDoc } from '@open-mercato/shared/lib/openapi'
import {
  buildPairingUri,
  hashPairingCode,
  hashShortCode,
  newPairingCode,
  newShortCode,
  pairingTtlSeconds,
  publicServerUrl,
} from '../../lib/codes'

export const metadata = {
  POST: { requireAuth: true, requireFeatures: ['mobile_auth.pair'] },
}

const responseSchema = z.object({
  id: z.string().uuid(),
  expiresAt: z.string(),
  pairingUri: z.string(),
  qrSvg: z.string(),
  shortCode: z.string().regex(/^\d{6}$/),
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
  const created = await em.transactional(async (tx) => {
    // Expired pending codes (any user) stop counting as "taken" 6-digit codes.
    await tx.execute(
      `update mobile_auth_pairings set status = 'cancelled' where status = 'pending' and expires_at <= now()`,
    )
    await tx.execute(
      `update mobile_auth_pairings set status = 'cancelled'
        where tenant_id = ? and user_id = ? and status = 'pending'`,
      [auth.tenantId, auth.sub],
    )
    // Retry on the rare collision with another pending 6-digit code.
    for (let attempt = 0; attempt < 10; attempt++) {
      const shortCode = newShortCode()
      const rows = (await tx.execute(
        `insert into mobile_auth_pairings (tenant_id, organization_id, user_id, code_hash, short_code_hash, expires_at)
         values (?, ?, ?, ?, ?, ?)
         on conflict (short_code_hash) where status = 'pending' and short_code_hash is not null do nothing
         returning id`,
        [auth.tenantId, auth.orgId ?? null, auth.sub, hashPairingCode(code), hashShortCode(shortCode), expiresAt],
      )) as Array<{ id: string }>
      if (rows[0]) return { id: rows[0].id, shortCode }
    }
    throw new Error('Could not allocate a unique pairing short code')
  })

  const pairingUri = buildPairingUri(publicServerUrl(req), code)
  const qrSvg = await QRCode.toString(pairingUri, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 })
  return Response.json({
    id: created.id,
    expiresAt: expiresAt.toISOString(),
    pairingUri,
    qrSvg,
    shortCode: created.shortCode,
  }, {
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
