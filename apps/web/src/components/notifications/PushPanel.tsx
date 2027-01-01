'use client'

import '@/styles/notifications.css'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { testPush, type PushTest } from '@/app/[locale]/(main)/notifications/push-actions'
import { usePush } from './use-push'
import { usePushHelp } from './use-push-help'

/** Push on this device, in the account's settings (ADR 0088): the switch, and a test while it is on. */
export default function PushPanel({ pushKey }: { pushKey: string }) {
  const t = useTranslations('Notifications.push')
  const id = useId()
  const { state, busy, failed, look, turnOn, turnOff } = usePush(pushKey)
  const help = usePushHelp(state)
  const [test, setTest] = useState<PushTest | 'sending' | null>(null)
  const on = state === 'on'
  const send = async () => {
    if (test === 'sending') return
    setTest('sending')
    setTest(await testPush().catch(() => 'failed' as const))
    // The push service may have said that it no longer knows this browser.
    look()
  }
  return (
    <section aria-labelledby={id} className="panel push-panel">
      <div className="push-row">
        <div>
          <h2 id={id} className="panel-title">
            {t('title')}
          </h2>
          <p className="panel-say">{help ?? t('say')}</p>
        </div>
        {(on || state === 'off') && (
          <label className="push-switch">
            <input
              type="checkbox"
              role="switch"
              aria-label={t('turnOn')}
              aria-busy={busy}
              checked={on !== busy}
              onChange={() => {
                setTest(null)
                if (on) turnOff()
                else turnOn()
              }}
            />
          </label>
        )}
      </div>
      {on && (
        <button
          type="button"
          className="btn btn-secondary"
          aria-disabled={test === 'sending'}
          onClick={() => void send()}
        >
          {t('test')}
        </button>
      )}
      <p role="status" className="push-said">
        {failed ? t('failed') : test && test !== 'sending' ? t(`tested.${test}`) : null}
      </p>
    </section>
  )
}
