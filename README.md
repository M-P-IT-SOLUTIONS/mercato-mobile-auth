# mercato-mobile-auth

Open Mercato module (`mobile_auth`) that logs a mobile app in by scanning a QR code: the user is logged in to the Open Mercato backend in a browser, opens **Mobile app → Mobile app login**, and scans the code with the app. The app receives a normal Open Mercato session for that user, without typing a password on the phone.

Status: **private proof of concept**, not published to npm yet. The repository has the dedicated module layout of [`create-mercato-module`](https://github.com/open-mercato/create-mercato-module) (`package.json` with `mercatoModule`, source in `src/modules/mobile_auth`), so it can be published later with `npx create-mercato-module publish mobile_auth`. `"private": true` prevents an accidental `npm publish` until then.

## Flow

1. Backend page `/backend/mobile-auth` calls `POST /api/mobile_auth/pairings`. The server creates a one-time code (256 random bits, valid 120 s, only its SHA-256 is stored), cancels the user's earlier unused codes and returns the QR code as SVG. It also returns a 6-digit `shortCode` shown under the QR code, for phones that cannot scan (only its HMAC is stored, unique among pending codes).
2. The QR code contains `openmercato-mobile://pair?server=<server URL>&code=<code>`. The app reads both, so it needs no server address built in.
3. The app calls `POST {server}/api/mobile_auth/pair` with the code and its device data. The code is claimed atomically (one scan wins), the server creates a session through Open Mercato's `authService` and answers like `POST /api/auth/login` with `remember=true`: `{ ok, token, refreshToken, expiresIn, tenantId, organizationId, userId }`.
4. The phone is registered in the `devices` module (shown in the user's devices), and `auth.login.success` is emitted for the audit trail.
5. The backend page polls `GET /api/mobile_auth/pairings/:id` and shows "Connected: <device>".

The app refreshes the session with the standard `POST /api/auth/session/refresh { refreshToken }`.

## API

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/mobile_auth/pairings` | session + `mobile_auth.pair` | new QR code for the caller |
| `GET /api/mobile_auth/pairings/:id` | session + `mobile_auth.pair`, own codes only | `pending` / `redeemed` / `expired` / `cancelled`, device name |
| `POST /api/mobile_auth/pair` | none (the code is the credential), 10 requests/min per IP | `{ code \| shortCode, deviceId, platform: ios\|android\|web, deviceName?, clientAppVersion?, osVersion? }` → session. Exactly one of `code` (from the QR code) or `shortCode` (6 digits) |

Errors of `pair`: `400 INVALID_PAIRING_CODE` (unknown, used, replaced or expired: one message for all), `400 VALIDATION_ERROR`, `403 ACCOUNT_UNAVAILABLE`, `429` (per IP), `429 TOO_MANY_ATTEMPTS` (too many wrong 6-digit codes on the whole server).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `MOBILE_AUTH_PUBLIC_URL` | `NEXT_PUBLIC_APP_URL`, `APP_URL`, then the request origin | server address put into the QR code. Set it when phones reach the server under another address, e.g. `http://10.0.2.2:3000` for the Android emulator |
| `MOBILE_AUTH_PAIRING_TTL_SECONDS` | `120` (15–600) | how long a code works |
| `MOBILE_AUTH_SHORT_CODE_FAILURES_PER_MINUTE` | `30` | wrong 6-digit codes allowed per minute for the whole server. Only a million codes exist, so the per-IP limit alone does not stop guessing from many addresses |
| `REMEMBER_ME_DAYS` | `30` | session lifetime (shared with Open Mercato login) |

## Permissions

`mobile_auth.pair` (superadmin, admin, employee by default): generate a QR code for one's own phone. The phone gets exactly the user's roles and permissions.

## Use it in an Open Mercato app

From the app folder (needs `gh auth login` with access to this private repository):

```bash
npx create-mercato-module link M-P-IT-SOLUTIONS/mercato-mobile-auth
yarn db:migrate
yarn mercato auth sync-role-acls
```

Without the tool: copy `src/modules/mobile_auth` into the app's `src/modules/`, add `{ id: 'mobile_auth', from: '@app' }` to `src/modules.ts`, then `yarn generate`, `yarn db:migrate`, `yarn mercato auth sync-role-acls`.

Needs the core modules `auth` and `devices` enabled. In apps created from the `crm` preset (0.10.1), enabling `devices` also needs `translations`: without it the query indexer logs `relation "entity_translations" does not exist` when a device is registered and the backend shows a schema warning. The `qrcode` package is a dependency (Open Mercato Enterprise already ships it).

## Security notes

- The QR code is a login while it is valid: short lifetime, single use, a new code cancels the previous one, the code is never stored in plain text, and the redeem endpoint is rate limited and gives one answer for every invalid case. The 6-digit code is the weak spot (a million values): it is stored as an HMAC keyed with `JWT_SECRET`, and wrong guesses are limited server-wide; switch to a longer code if that is not enough.
- No JWT or refresh token is ever put into the QR code; the session is created only when the code is redeemed.
- Use HTTPS in any non-local setup.
- Not done yet: an optional confirmation in the backend ("Log in Pixel 8? Yes/No") after the scan, against photographed codes; behaviour with the enterprise MFA module is not verified (assumption: the backend session already passed MFA).

## Live checks

```bash
node test/live/pairing-check.mjs http://localhost:3000
```

Covers: create, status, redeem, API call and refresh with the phone's tokens, replay refused, older code cancelled, wrong code and invalid body, no anonymous code creation, the 6-digit code (redeem, replay, both kinds at once).

`node test/live/short-code-limit-check.mjs` checks the server-wide limit on wrong 6-digit codes; run it with `MOBILE_AUTH_SHORT_CODE_FAILURES_PER_MINUTE=3` and expect `400, 400, 400, 429, 429`.
