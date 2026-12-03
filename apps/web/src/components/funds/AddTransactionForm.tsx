'use client'

import { useRef } from 'react'
import { useTranslations } from 'next-intl'
import { addTransaction } from '@/app/[locale]/(main)/funds/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyField } from './MoneyField'
import type { MemberOption } from './types'
import { useAction } from '@/hooks/use-action'

const select =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function AddTransactionForm({ members }: { members: MemberOption[] }) {
  const ref = useRef<HTMLFormElement>(null)
  const { pending, run } = useAction()
  const t = useTranslations('Funds')
  const tf = useTranslations('Funds.transactionForm')
  return (
    <form
      ref={ref}
      action={(fd) =>
        run(
          () => addTransaction(fd),
          () => ref.current?.reset(),
        )
      }
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
    >
      <div className="space-y-1">
        <Label htmlFor="tx-type">{tf('type')}</Label>
        <select id="tx-type" name="type" className={select} defaultValue="contribution">
          <option value="contribution">{t('income')}</option>
          <option value="expense">{t('expense')}</option>
        </select>
      </div>
      <MoneyField id="tx-amount" />
      <div className="space-y-1">
        <Label htmlFor="tx-date">{tf('date')}</Label>
        <Input id="tx-date" name="date" type="date" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="tx-category">{tf('category')}</Label>
        <Input id="tx-category" name="category" placeholder={tf('categoryPlaceholder')} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="tx-member">{tf('member')}</Label>
        <select id="tx-member" name="memberId" className={select} defaultValue="">
          <option value="">{tf('noMember')}</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="tx-reason">{tf('note')}</Label>
        <Input id="tx-reason" name="reason" />
      </div>
      <Button type="submit" disabled={pending} className="sm:col-span-2 lg:col-span-3 lg:w-fit">
        {tf('submit')}
      </Button>
    </form>
  )
}
