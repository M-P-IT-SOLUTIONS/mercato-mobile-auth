"use client"
import { useCallback, useEffect, useState } from 'react'
import { Page, PageHeader, PageBody } from '@open-mercato/ui/backend/Page'
import { Button } from '@open-mercato/ui/primitives/button'
import { apiCall } from '@open-mercato/ui/backend/utils/apiCall'
import { useT } from '@open-mercato/shared/lib/i18n/context'

type Pairing = { id: string; expiresAt: string; qrSvg: string; shortCode: string }
type PairingStatus = {
  status: 'pending' | 'redeemed' | 'expired' | 'cancelled'
  deviceName: string | null
  devicePlatform: string | null
}

const POLL_MS = 2000

export default function MobileAuthPage() {
  const t = useT()
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [status, setStatus] = useState<PairingStatus | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const generate = useCallback(async () => {
    setBusy(true)
    setError(null)
    setStatus(null)
    const call = await apiCall<Pairing>('/api/mobile_auth/pairings', { method: 'POST' })
    setBusy(false)
    if (!call.ok || !call.result) {
      setPairing(null)
      setError(t('mobileAuth.errors.generateFailed', 'Could not create a QR code.'))
      return
    }
    setPairing(call.result)
  }, [t])

  // Poll while the code is waiting for the phone; stop once it is used, replaced or expired.
  useEffect(() => {
    if (!pairing) return
    if (status && status.status !== 'pending') return
    const timer = setInterval(async () => {
      setNow(Date.now())
      const call = await apiCall<PairingStatus>(`/api/mobile_auth/pairings/${pairing.id}`)
      if (call.ok && call.result) setStatus(call.result)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [pairing, status])

  const secondsLeft = pairing ? Math.max(0, Math.round((new Date(pairing.expiresAt).getTime() - now) / 1000)) : 0
  const state = status?.status ?? (pairing ? (secondsLeft > 0 ? 'pending' : 'expired') : null)
  const device = status?.deviceName || status?.devicePlatform || t('mobileAuth.status.unknownDevice', 'mobile device')

  return (
    <Page>
      <PageHeader
        title={t('mobileAuth.page.title', 'Log in the mobile app')}
        description={t('mobileAuth.page.description', 'Scan the QR code with the mobile app to log it in as you.')}
      />
      <PageBody>
        <div className="flex max-w-md flex-col items-start gap-4">
          <Button onClick={generate} disabled={busy}>
            {pairing ? t('mobileAuth.actions.regenerate', 'New QR code') : t('mobileAuth.actions.generate', 'Show QR code')}
          </Button>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          {pairing && state === 'pending' ? (
            <>
              <div
                aria-label="QR"
                className="h-64 w-64 rounded-lg border bg-white p-2"
                // SVG generated on the server by the qrcode library from our own pairing URI.
                dangerouslySetInnerHTML={{ __html: pairing.qrSvg }}
              />
              <div className="flex flex-col gap-1">
                <span className="text-sm text-muted-foreground">
                  {t('mobileAuth.shortCode.label', 'Or type this code in the app')}
                </span>
                <span className="font-mono text-3xl font-semibold tracking-[0.3em]" aria-label="code">
                  {`${pairing.shortCode.slice(0, 3)} ${pairing.shortCode.slice(3)}`}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">
                {t('mobileAuth.status.waiting', 'Waiting for the phone to scan or type the code. Expires in {seconds} s.', { seconds: secondsLeft })}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('mobileAuth.hint.security', 'Anyone who scans this code is logged in as you.')}
              </p>
            </>
          ) : null}
          {state === 'redeemed' ? (
            <p className="text-sm font-medium">{t('mobileAuth.status.redeemed', 'Connected: {device}', { device })}</p>
          ) : null}
          {state === 'expired' ? <p className="text-sm">{t('mobileAuth.status.expired', 'The code has expired. Generate a new one.')}</p> : null}
          {state === 'cancelled' ? <p className="text-sm">{t('mobileAuth.status.cancelled', 'This code was replaced by a newer one.')}</p> : null}
        </div>
      </PageBody>
    </Page>
  )
}
