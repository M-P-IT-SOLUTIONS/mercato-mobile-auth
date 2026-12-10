// Live checks of the QR pairing flow against a local app with demo data.
// Usage: node test/live/pairing-check.mjs [baseUrl]
const BASE = process.argv[2] ?? 'http://localhost:3000'
const log = (title, data) => console.log(`\n### ${title}\n` + JSON.stringify(data, null, 2))

async function call(method, path, { token, json, form } = {}) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  let body
  if (json) { headers['content-type'] = 'application/json'; body = JSON.stringify(json) }
  if (form) body = form
  const res = await fetch(BASE + path, { method, headers, body })
  const text = await res.text()
  try { return { status: res.status, data: JSON.parse(text) } } catch { return { status: res.status, data: text } }
}

// The person at the computer is logged in (password login stands in for the backend session).
const form = new FormData()
form.set('email', 'employee@acme.com'); form.set('password', 'secret')
const web = (await call('POST', '/api/auth/login', { form })).data.token

// 1. Backend creates a QR code
const created = await call('POST', '/api/mobile_auth/pairings', { token: web })
const uri = new URL(created.data.pairingUri)
const code = uri.searchParams.get('code')
log('1. create pairing (backend)', {
  http: created.status, scheme: uri.protocol, server: uri.searchParams.get('server'),
  codeLength: code?.length, hasQrSvg: String(created.data.qrSvg).startsWith('<svg'), expiresAt: created.data.expiresAt,
})

// 2. Status before scanning
const before = await call('GET', `/api/mobile_auth/pairings/${created.data.id}`, { token: web })
log('2. status before scan', { http: before.status, status: before.data.status })

// 3. Phone redeems the code
const device = { deviceId: `pixel-${Date.now()}`, deviceName: 'Pixel 8 (test)', platform: 'android', clientAppVersion: '0.1.0' }
const paired = await call('POST', '/api/mobile_auth/pair', { json: { code, ...device } })
log('3. phone redeems code', { http: paired.status, ok: paired.data.ok, hasToken: !!paired.data.token, hasRefresh: !!paired.data.refreshToken, expiresIn: paired.data.expiresIn })

// 4. The phone's token works against the API, as the same user
const pull = await call('GET', '/api/customers/people?pageSize=1', { token: paired.data.token })
log('4. API call with the phone token', { http: pull.status, items: pull.data.items?.length })

// 5. Refresh token works with the standard endpoint
const refreshed = await call('POST', '/api/auth/session/refresh', { json: { refreshToken: paired.data.refreshToken } })
log('5. refresh with the phone refresh token', { http: refreshed.status, hasAccessToken: !!refreshed.data.accessToken })

// 6. Status after scanning shows the device
const after = await call('GET', `/api/mobile_auth/pairings/${created.data.id}`, { token: web })
log('6. status after scan (backend polls this)', { http: after.status, status: after.data.status, deviceName: after.data.deviceName })

// 7. Same code again (replay / second phone) is refused
const replay = await call('POST', '/api/mobile_auth/pair', { json: { code, ...device, deviceId: 'other' } })
log('7. same code a second time', { http: replay.status, code: replay.data.error?.code })

// 8. A new code cancels the previous unused one
const a = await call('POST', '/api/mobile_auth/pairings', { token: web })
const b = await call('POST', '/api/mobile_auth/pairings', { token: web })
const aCode = new URL(a.data.pairingUri).searchParams.get('code')
const old = await call('POST', '/api/mobile_auth/pair', { json: { code: aCode, ...device } })
const aStatus = await call('GET', `/api/mobile_auth/pairings/${a.data.id}`, { token: web })
log('8. older code after a newer one was generated', { http: old.status, code: old.data.error?.code, status: aStatus.data.status, newer: b.status })

// 9. Guessing and bad input
const guess = await call('POST', '/api/mobile_auth/pair', { json: { code: 'x'.repeat(43), ...device } })
const bad = await call('POST', '/api/mobile_auth/pair', { json: { code: 'short' } })
log('9. wrong code / invalid body', { guess: [guess.status, guess.data.error?.code], bad: [bad.status, bad.data.error?.code] })

// 10. Without a backend session nobody can create codes
const anon = await call('POST', '/api/mobile_auth/pairings')
log('10. create pairing without login', { http: anon.status })

// 11. 6-digit code shown under the QR code logs the phone in too
const s = await call('POST', '/api/mobile_auth/pairings', { token: web })
const shortPair = await call('POST', '/api/mobile_auth/pair', { json: { shortCode: s.data.shortCode, ...device, deviceId: 'typed-code-device' } })
const shortStatus = await call('GET', `/api/mobile_auth/pairings/${s.data.id}`, { token: web })
log('11. 6-digit code', { shortCode: /^\d{6}$/.test(s.data.shortCode), http: shortPair.status, hasToken: !!shortPair.data.token, status: shortStatus.data.status })

// 12. The same 6 digits a second time, and both code kinds at once
const shortReplay = await call('POST', '/api/mobile_auth/pair', { json: { shortCode: s.data.shortCode, ...device } })
const both = await call('POST', '/api/mobile_auth/pair', { json: { shortCode: '123456', code: 'x'.repeat(43), ...device } })
log('12. reused 6-digit code / both kinds', { reused: [shortReplay.status, shortReplay.data.error?.code], both: [both.status, both.data.error?.code] })
