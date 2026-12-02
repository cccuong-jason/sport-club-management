'use client'

import { useRef } from 'react'
import { createMonthlyFund } from '@/app/[locale]/(main)/funds/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyField } from './MoneyField'
import { useAction } from './useAction'

export function CreateMonthlyFundForm() {
  const ref = useRef<HTMLFormElement>(null)
  const { pending, run } = useAction()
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
        <Label htmlFor="mf-title">Tên đợt thu</Label>
        <Input id="mf-title" name="title" placeholder="VD: Quỹ tháng 12/2026" required />
      </div>
      <MoneyField id="mf-amount" label="Mỗi người (VND)" />
      <div className="space-y-1">
        <Label htmlFor="mf-due">Hạn nộp</Label>
        <Input id="mf-due" name="dueDate" type="date" />
      </div>
      <Button type="submit" disabled={pending} className="sm:col-span-4 sm:w-fit">
        Tạo đợt thu cho cả đội
      </Button>
    </form>
  )
}
