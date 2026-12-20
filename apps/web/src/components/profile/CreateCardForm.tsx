'use client'

import { useRouter } from '@/i18n/routing'
import { useTranslations } from 'next-intl'
import { createPlayerCard } from '@/app/[locale]/(main)/profile/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
        <Input
          id="displayName"
          name="displayName"
          defaultValue={defaultName}
          required
          minLength={2}
          maxLength={40}
          className="max-w-sm"
        />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('positions')}</legend>
        <p className="text-xs text-muted-foreground">{t('positionsHint')}</p>
        <div className="flex flex-wrap gap-2">
          {positions.map((p, i) => (
            <label
              key={p.id}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-foreground has-[:checked]:font-semibold"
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
          className="flex h-10 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="">{t('provinceNone')}</option>
          {provinces.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" disabled={pending} className="min-h-11">
        {pending ? t('creating') : t('accept')}
      </Button>
    </form>
  )
}
