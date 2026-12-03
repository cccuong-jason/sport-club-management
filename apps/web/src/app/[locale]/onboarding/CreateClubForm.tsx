'use client'

import { useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { useActionToast } from '@/hooks/use-action'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
      className="space-y-4 rounded-xl border bg-card p-6 text-left"
    >
      <div className="space-y-1">
        <Label htmlFor="club-name">{t('name')}</Label>
        <Input
          id="club-name"
          name="name"
          placeholder={t('namePlaceholder')}
          required
          minLength={3}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="club-sport">{t('sport')}</Label>
        <select
          id="club-sport"
          name="sport"
          required
          defaultValue="football"
          className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          {SPORTS.map((v) => (
            <option key={v} value={v}>
              {tSport(v)}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="club-desc">{t('description')}</Label>
        <Input id="club-desc" name="description" placeholder={t('descriptionPlaceholder')} />
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={onBack}>
          {t('back')}
        </Button>
        <Button type="submit" disabled={pending} className="flex-1">
          {pending ? t('creating') : t('submit')}
        </Button>
      </div>
    </form>
  )
}
