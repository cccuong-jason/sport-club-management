'use client'

import { useRouter } from '@/i18n/routing'
import { useTranslations } from 'next-intl'
import { createPlayerCard } from '@/app/[locale]/(main)/profile/actions'
import { fieldClass } from '@/components/team/field'
import { Label } from '@/components/ui/label'
import { useAction } from '@/hooks/use-action'

/**
 * Creates the player card after the player read the terms (ADR 0039). A position is
 * for the information page, one for each sport (ADR 0070). Options come from the
 * server (the contract's provinces), so the zod contract stays off the client.
 */
export function CreateCardForm({
  defaultName,
  termsVersion,
  provinces,
}: {
  defaultName: string
  termsVersion: string
  provinces: { id: string; label: string }[]
}) {
  const t = useTranslations('Profile.create')
  const { pending, run } = useAction()
  const router = useRouter()
  return (
    <form
      action={(fd) =>
        run(
          () => createPlayerCard(fd),
          () => router.refresh(),
        )
      }
      className="space-y-5"
    >
      <input type="hidden" name="termsVersion" value={termsVersion} />
      <div className="space-y-1.5">
        <Label htmlFor="displayName">{t('displayName')}</Label>
        <input
          id="displayName"
          name="displayName"
          defaultValue={defaultName}
          required
          minLength={2}
          maxLength={40}
          className={`${fieldClass} max-w-sm`}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="homeProvince">{t('province')}</Label>
        <select
          id="homeProvince"
          name="homeProvince"
          defaultValue=""
          className={`${fieldClass} max-w-sm`}
        >
          <option value="">{t('provinceNone')}</option>
          {provinces.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" disabled={pending} className="btn btn-primary">
        {pending ? t('creating') : t('accept')}
      </button>
    </form>
  )
}
