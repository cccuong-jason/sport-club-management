'use client'

import { useRef } from 'react'
import { useTranslations } from 'next-intl'
import { createEvent } from '@/app/[locale]/(main)/events/actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAction } from '@/hooks/use-action'

const field =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** Native inputs: lighter than a JS date picker and better on phones. */
export function CreateEventForm({
  seasons = [],
}: {
  seasons?: Array<{ id: string; name: string }>
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const { pending, run } = useAction()
  const t = useTranslations('Events')
  const today = new Date().toISOString().slice(0, 10)

  const submit = (formData: FormData) =>
    run(
      () => createEvent(formData),
      () => formRef.current?.reset(),
    )

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('form.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form ref={formRef} action={submit} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="ev-title">{t('form.eventTitle')}</Label>
            <Input
              id="ev-title"
              name="title"
              placeholder={t('form.eventTitlePlaceholder')}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-type">{t('form.type')}</Label>
            <select id="ev-type" name="type" defaultValue="training" className={field}>
              <option value="training">{t('type.training')}</option>
              <option value="match">{t('type.match')}</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-date">{t('form.date')}</Label>
            <Input id="ev-date" name="date" type="date" defaultValue={today} required />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-2">
              <Label htmlFor="ev-start">{t('form.start')}</Label>
              <Input id="ev-start" name="startTime" type="time" defaultValue="18:00" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ev-end">{t('form.end')}</Label>
              <Input id="ev-end" name="endTime" type="time" defaultValue="20:00" required />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-location">{t('form.location')}</Label>
            <Input
              id="ev-location"
              name="location"
              placeholder={t('form.locationPlaceholder')}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-season">{t('form.season')}</Label>
            <select id="ev-season" name="seasonId" defaultValue="" className={field}>
              <option value="">{t('form.noSeason')}</option>
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-fee">{t('form.fee')}</Label>
            <Input
              id="ev-fee"
              name="matchFee"
              inputMode="numeric"
              placeholder={t('form.feePlaceholder')}
              pattern="[0-9.,\s]*"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={pending} className="w-full md:w-auto">
              {pending ? t('form.submitting') : t('form.submit')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
