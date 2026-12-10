// Server-wide limit on wrong 6-digit codes. Run with a low limit, e.g.
// MOBILE_AUTH_SHORT_CODE_FAILURES_PER_MINUTE=3 in the app's .env, and at least
// a minute after other pairing calls (the per-IP limit is 10 per minute).
// Usage: node test/live/short-code-limit-check.mjs [baseUrl]
const BASE = process.argv[2] ?? 'http://localhost:3000'
const statuses = []
for (let i = 0; i < 5; i++) {
  const wrong = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')
  const res = await fetch(`${BASE}/api/mobile_auth/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ shortCode: wrong, deviceId: 'guess', platform: 'android' }),
  })
  const data = await res.json().catch(() => ({}))
  statuses.push(`${res.status} ${data.error?.code ?? data.error ?? ''}`.trim())
}
console.log(JSON.stringify({ wrongCodes: statuses }, null, 2))
