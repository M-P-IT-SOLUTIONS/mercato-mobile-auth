import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto'
import { getAppBaseUrl } from '@open-mercato/shared/lib/url'

/** How long a QR code can be redeemed. Short on purpose: the code is a login while it is valid. */
export function pairingTtlSeconds(): number {
  const raw = Number(process.env.MOBILE_AUTH_PAIRING_TTL_SECONDS)
  return Number.isFinite(raw) && raw >= 15 && raw <= 600 ? Math.floor(raw) : 120
}

/** 256 random bits, URL-safe. Never stored: only its hash is. */
export function newPairingCode(): string {
  return randomBytes(32).toString('base64url')
}

export function hashPairingCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex')
}

/** 6 digits to type in the app when scanning is not possible. */
export function newShortCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

export const SHORT_CODE_PATTERN = /^\d{6}$/

/**
 * Only a million 6-digit codes exist, so a plain hash could be reversed from a
 * database dump in a moment. An HMAC keyed with the server's JWT secret cannot.
 */
export function hashShortCode(code: string): string {
  const secret = process.env.JWT_SECRET || 'mobile_auth-dev-only'
  return createHmac('sha256', `mobile_auth:${secret}`).update(code, 'utf8').digest('hex')
}

/** Failed 6-digit attempts allowed per minute for the whole server, on top of the per-IP limit. */
export const SHORT_CODE_GLOBAL_LIMIT = {
  points: Number(process.env.MOBILE_AUTH_SHORT_CODE_FAILURES_PER_MINUTE) || 30,
  duration: 60,
  keyPrefix: 'mobile_auth_short_code_failures',
}

/**
 * Server address the phone should talk to. Behind a proxy or on an emulator it
 * differs from what the browser sees, so it can be set explicitly
 * (e.g. MOBILE_AUTH_PUBLIC_URL=http://10.0.2.2:3000 for the Android emulator).
 */
export function publicServerUrl(req: Request): string {
  const configured = process.env.MOBILE_AUTH_PUBLIC_URL?.trim()
  return (configured || getAppBaseUrl(req)).replace(/\/+$/, '')
}

/** What the QR code contains. The app reads `server` and `code` and calls POST {server}/api/mobile_auth/pair. */
export function buildPairingUri(server: string, code: string): string {
  const params = new URLSearchParams({ server, code })
  return `openmercato-mobile://pair?${params.toString()}`
}
