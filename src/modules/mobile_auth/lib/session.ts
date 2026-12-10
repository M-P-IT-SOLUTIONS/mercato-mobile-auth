import type { AwilixContainer } from 'awilix'
import type { EntityManager } from '@mikro-orm/postgresql'
import { signJwt } from '@open-mercato/shared/lib/auth/jwt'
import { User } from '@open-mercato/core/modules/auth/data/entities'
import { isStaffTenantActive } from '@open-mercato/core/modules/auth/lib/tenantEligibility'

/** Same lifetimes as POST /api/auth/login with remember=true. */
export const ACCESS_TOKEN_SECONDS = 60 * 60 * 8

type AuthServiceLike = {
  getUserRoles(user: User, tenantId: string | null): Promise<string[]>
  updateLastLoginAt(user: User): Promise<void>
  createSession(user: User, expiresAt: Date): Promise<{ session: { id: string }; token: string }>
}

export type IssuedSession = {
  user: User
  sessionId: string
  token: string
  refreshToken: string
}

export class SessionNotIssuedError extends Error {}

/**
 * Issues a normal Open Mercato staff session for the user who showed the QR
 * code, the same way the login route does after a password check: a session
 * row (refresh token) plus a signed access token with the user's roles.
 */
export async function issueSessionForUser(container: AwilixContainer, userId: string, tenantId: string): Promise<IssuedSession> {
  const em = (container.resolve('em') as EntityManager).fork()
  const user = await em.findOne(User, { id: userId, tenantId, deletedAt: null })
  if (!user || user.isConfirmed === false) throw new SessionNotIssuedError('User is not active')
  if (!(await isStaffTenantActive(em, user.tenantId))) throw new SessionNotIssuedError('Tenant is not active')

  const auth = container.resolve('authService') as AuthServiceLike
  const rememberMeDays = Number(process.env.REMEMBER_ME_DAYS || '30')
  const expiresAt = new Date(Date.now() + rememberMeDays * 24 * 60 * 60 * 1000)
  const { session, token: refreshToken } = await auth.createSession(user, expiresAt)
  const roles = await auth.getUserRoles(user, tenantId)
  await auth.updateLastLoginAt(user)

  const token = signJwt({
    sub: String(user.id),
    sid: String(session.id),
    tenantId,
    orgId: user.organizationId ? String(user.organizationId) : null,
    email: user.email,
    roles,
  })
  return { user, sessionId: String(session.id), token, refreshToken }
}
