'use client'

import { useRef } from 'react'
import { useTranslations } from 'next-intl'
import { createMonthlyFund } from '@/app/[locale]/(main)/funds/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyField } from './MoneyField'
import { useAction } from '@/hooks/use-action'

export function CreateMonthlyFundForm() {
  const ref = useRef<HTMLFormElement>(null)
  const { pending, run } = useAction()
  const t = useTranslations('Funds.monthlyForm')
  return (
    <form
      ref={ref}
      action={(fd) =>
        run(
          () => createMonthlyFund(fd),
          () => ref.current?.reset(),
        )
      }
      className="grid gap-3 rounded-lg border p-4 sm:grid-cols-4 sm:items-end"
    >
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="mf-title">{t('title')}</Label>
        <Input id="mf-title" name="title" placeholder={t('titlePlaceholder')} required />
      </div>
      <MoneyField id="mf-amount" label={t('perMember')} />
      <div className="space-y-1">
        <Label htmlFor="mf-due">{t('dueDate')}</Label>
        <Input id="mf-due" name="dueDate" type="date" />
      </div>
      <Button type="submit" disabled={pending} className="sm:col-span-4 sm:w-fit">
        {t('submit')}
      </Button>
    </form>
  )
}
