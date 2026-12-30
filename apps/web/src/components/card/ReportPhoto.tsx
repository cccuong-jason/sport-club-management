'use client'

import type { PhotoReportReason } from '@scm/contract'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { reportPhoto } from '@/app/[locale]/(main)/profile/card/actions'
import { useActionMessage } from '@/hooks/use-action'

/** The contract's reasons; the type keeps the two in step without its code in this page. */
const REASONS: readonly PhotoReportReason[] = [
  'not_the_player',
  'offensive',
  'against_my_will',
  'other',
]

/** Hides somebody's picture until an operator has looked at it; only for people who are signed in. */
export function ReportPhoto({ slug, label }: { slug: string; label: string }) {
  const t = useTranslations('Card.report')
  const message = useActionMessage()
  const [pending, start] = useTransition()
  const [said, setSaid] = useState<string | null>(null)
  if (said) return <p role="status">{said}</p>
  return (
    <details className="card-report">
      <summary>{label}</summary>
      <form
        action={(form) =>
          start(async () => {
            const reason = REASONS.find((r) => r === form.get('reason'))
            if (reason) setSaid(message(await reportPhoto(slug, reason)))
          })
        }
      >
        <fieldset>
          <legend>{t('title')}</legend>
          {REASONS.map((r) => (
            <label key={r}>
              <input type="radio" name="reason" value={r} required />
              {t(r)}
            </label>
          ))}
        </fieldset>
        <p className="text-muted-foreground">{t('note')}</p>
        <button type="submit" className="btn btn-secondary" disabled={pending}>
          {t('send')}
        </button>
      </form>
    </details>
  )
}
