'use client'

import { useRouter } from '@/i18n/routing'
import { useTranslations } from 'next-intl'
import { createPlayerCard } from '@/app/[locale]/(main)/profile/actions'
import { fieldClass } from '@/components/team/field'
import { Label } from '@/components/ui/label'
import { useAction } from '@/hooks/use-action'

/**
 * Creates the player card after the player read the terms (ADR 0039). Options come from the
 * server (the contract's positions and provinces), so the zod contract stays off the client.
 */
export function CreateCardForm({
  defaultName,
  termsVersion,
  positions,
  provinces,
}: {
  defaultName: string
  termsVersion: string
  positions: { id: string; label: string }[]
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
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('positions')}</legend>
        <p className="text-xs text-muted-foreground">{t('positionsHint')}</p>
        <div className="flex flex-wrap gap-2">
          {positions.map((p, i) => (
            <label
              key={p.id}
              className="inline-flex min-h-12 cursor-pointer items-center gap-2.5 rounded-lg bg-surface-raised px-4 has-[:checked]:bg-surface-strong has-[:checked]:font-semibold"
            >
              <input
                type="checkbox"
                name="positions"
                value={p.id}
                defaultChecked={i === 2}
                className="size-4 accent-[hsl(var(--action-ink))]"
              />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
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
