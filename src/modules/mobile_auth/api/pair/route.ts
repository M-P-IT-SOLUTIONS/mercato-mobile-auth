import { z } from 'zod'
import type { EntityManager } from '@mikro-orm/postgresql'
import { createRequestContainer } from '@open-mercato/shared/lib/di/container'
import { readJsonSafe } from '@open-mercato/shared/lib/http/readJsonSafe'
import { createLogger } from '@open-mercato/shared/lib/logger'
import type { CommandBus, CommandRuntimeContext } from '@open-mercato/shared/lib/commands'
import type { OpenApiRouteDoc } from '@open-mercato/shared/lib/openapi'
import { emitAuthEvent } from '@open-mercato/core/modules/auth/events'
import { hashPairingCode } from '../../lib/codes'
import { ACCESS_TOKEN_SECONDS, issueSessionForUser, SessionNotIssuedError } from '../../lib/session'

const logger = createLogger('mobile_auth').child({ component: 'pair' })

// Public: the phone has no session yet, the one-time code is the credential.
// Rate limited per client IP like the other unauthenticated auth endpoints.
export const metadata = {
  POST: { requireAuth: false, rateLimit: { points: 10, duration: 60, keyPrefix: 'mobile_auth_pair' } },
}

const pairSchema = z.object({
  code: z.string().min(20).max(200),
  deviceId: z.string().trim().min(1).max(255),
  deviceName: z.string().trim().max(120).optional(),
  platform: z.enum(['ios', 'android', 'web']),
  clientAppVersion: z.string().trim().max(64).optional(),
  osVersion: z.string().trim().max(64).optional(),
})

const responseSchema = z.object({
  ok: z.literal(true),
  token: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number(),
  tenantId: z.string(),
  organizationId: z.string().nullable(),
  userId: z.string(),
})

// One message for unknown, used, cancelled and expired codes: the caller learns nothing about which.
function invalidCode() {
  return Response.json({ error: { code: 'INVALID_PAIRING_CODE', message: 'The QR code is invalid or has expired. Generate a new one.' } }, { status: 400 })
}

type Claimed = { id: string; tenant_id: string; organization_id: string | null; user_id: string }

export async function POST(req: Request) {
  const parsed = pairSchema.safeParse(await readJsonSafe(req))
  if (!parsed.success) {
    return Response.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid pairing request', details: parsed.error.issues } }, { status: 400 })
  }
  const input = parsed.data
  const container = await createRequestContainer()
  const em = (container.resolve('em') as EntityManager).fork()

  // Claim the code atomically: of two concurrent scans only one gets the row back.
  const claimed = (await em.execute(
    `update mobile_auth_pairings
        set status = 'redeemed', redeemed_at = now(), device_id = ?, device_name = ?, device_platform = ?
      where code_hash = ? and status = 'pending' and expires_at > now()
      returning id, tenant_id, organization_id, user_id`,
    [input.deviceId, input.deviceName ?? null, input.platform, hashPairingCode(input.code)],
  )) as Claimed[]
  const pairing = claimed[0]
  if (!pairing) return invalidCode()

  let session
  try {
    session = await issueSessionForUser(container, pairing.user_id, pairing.tenant_id)
  } catch (error) {
    if (!(error instanceof SessionNotIssuedError)) throw error
    return Response.json({ error: { code: 'ACCOUNT_UNAVAILABLE', message: 'This account cannot log in.' } }, { status: 403 })
  }
  await em.execute('update mobile_auth_pairings set session_id = ? where id = ?', [session.sessionId, pairing.id])

  // Show the phone in the user's device list (devices module). A failure here
  // must not undo a successful login, so it is only logged.
  try {
    const commandCtx: CommandRuntimeContext = {
      container,
      auth: { sub: pairing.user_id, tenantId: pairing.tenant_id, orgId: pairing.organization_id } as CommandRuntimeContext['auth'],
      organizationScope: null,
      selectedOrganizationId: pairing.organization_id,
      organizationIds: pairing.organization_id ? [pairing.organization_id] : null,
      request: req,
    }
    await (container.resolve('commandBus') as CommandBus).execute('devices.user_devices.register', {
      input: {
        tenantId: pairing.tenant_id,
        organizationId: pairing.organization_id,
        userId: pairing.user_id,
        deviceId: input.deviceId,
        platform: input.platform,
        clientAppVersion: input.clientAppVersion ?? null,
        osVersion: input.osVersion ?? null,
      },
      ctx: commandCtx,
    })
  } catch (error) {
    logger.warn('Device registration after QR login failed', { err: error, pairingId: pairing.id })
  }

  void emitAuthEvent('auth.login.success', {
    id: pairing.user_id,
    email: session.user.email,
    tenantId: pairing.tenant_id,
    organizationId: pairing.organization_id,
  }).catch(() => undefined)

  return Response.json({
    ok: true,
    token: session.token,
    refreshToken: session.refreshToken,
    expiresIn: ACCESS_TOKEN_SECONDS,
    tenantId: pairing.tenant_id,
    organizationId: pairing.organization_id,
    userId: pairing.user_id,
  }, { headers: { 'cache-control': 'no-store' } })
}

export const openApi: OpenApiRouteDoc = {
  tag: 'MobileAuth',
  summary: 'Log a mobile app in with a QR code',
  methods: {
    POST: {
      summary: 'Redeem a one-time pairing code and receive a session',
      description: 'Called by the mobile app after scanning the QR code. Returns the same token and refresh token as POST /api/auth/login with remember=true; refresh with POST /api/auth/session/refresh.',
      tags: ['MobileAuth'],
      requestBody: { schema: pairSchema },
      responses: [{ status: 200, description: 'Session for the user who created the code', schema: responseSchema }],
      errors: [
        { status: 400, description: 'Invalid, used or expired code', schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) },
        { status: 403, description: 'The account or tenant cannot log in', schema: z.object({ error: z.object({ code: z.string(), message: z.string() }) }) },
        { status: 429, description: 'Too many attempts', schema: z.object({ error: z.string() }) },
      ],
    },
  },
}
