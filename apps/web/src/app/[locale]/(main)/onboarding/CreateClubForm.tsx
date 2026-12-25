'use client'

import { useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { useActionToast } from '@/hooks/use-action'
import { SPORTS } from '@/lib/format'
import { createClubAction } from './actions'

export function CreateClubForm({ onBack }: { onBack: () => void }) {
  const [pending, start] = useTransition()
  const t = useTranslations('Onboarding.create')
  const tSport = useTranslations('Sports')
  const show = useActionToast()
  return (
    <form
      action={(fd) =>
        start(async () => {
          const r = await createClubAction(fd)
          if (r && !r.success) show(r)
        })
      }
      className="grid gap-5"
    >
      <div>
        <label htmlFor="club-name" className="form-label">
          {t('name')}
        </label>
        <input
          className="field"
          id="club-name"
          name="name"
          placeholder={t('namePlaceholder')}
          required
          minLength={3}
        />
      </div>
      <div>
        <label htmlFor="club-sport" className="form-label">
          {t('sport')}
        </label>
        <select id="club-sport" name="sport" required defaultValue="football" className="field">
          {SPORTS.map((v) => (
            <option key={v} value={v}>
              {tSport(v)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="club-desc" className="form-label">
          {t('description')}
        </label>
        <input
          className="field"
          id="club-desc"
          name="description"
          placeholder={t('descriptionPlaceholder')}
        />
      </div>
      <div className="flex gap-2">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          {t('back')}
        </button>
        <button type="submit" disabled={pending} className="btn btn-primary flex-1">
          {pending ? t('creating') : t('submit')}
        </button>
      </div>
    </form>
  )
}
