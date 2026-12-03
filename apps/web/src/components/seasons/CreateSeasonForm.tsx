'use client'

import { useRef } from 'react'
import { useTranslations } from 'next-intl'
import { useAction } from '@/hooks/use-action'
import { createSeason } from '@/app/[locale]/(main)/seasons/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function CreateSeasonForm() {
  const ref = useRef<HTMLFormElement>(null)
  const { pending, run } = useAction()
  const t = useTranslations('Seasons.form')
  return (
    <form
      ref={ref}
      action={(fd) =>
        run(
          () => createSeason(fd),
          () => ref.current?.reset(),
        )
      }
      className="grid gap-3 sm:grid-cols-4 sm:items-end"
    >
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="season-name">{t('name')}</Label>
        <Input id="season-name" name="name" placeholder={t('namePlaceholder')} required />
      </div>
      <div className="space-y-1">
        <Label htmlFor="season-start">{t('start')}</Label>
        <Input id="season-start" name="startDate" type="date" required />
      </div>
      <div className="space-y-1">
        <Label htmlFor="season-end">{t('end')}</Label>
        <Input id="season-end" name="endDate" type="date" required />
      </div>
      <Button type="submit" disabled={pending} className="sm:col-start-4">
        {t('submit')}
      </Button>
    </form>
  )
}
