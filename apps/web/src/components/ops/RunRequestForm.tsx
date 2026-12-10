'use client'

import { useTranslations } from 'next-intl'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAction } from '@/hooks/use-action'
import type { ActionResult } from '@/lib/action-result'

type Option = { id: string; label: string }

/** Ask the worker for runs: an area, some sources, dry or live. */
export function RunRequestForm({
  areas,
  sources,
  action,
}: {
  areas: Option[]
  sources: (Option & { enabled: boolean })[]
  action: (form: FormData) => Promise<ActionResult>
}) {
  const t = useTranslations('Ops.runs.form')
  const { pending, run } = useAction()
  const formRef = useRef<HTMLFormElement>(null)
  return (
    <form
      ref={formRef}
      className="grid gap-4 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        run(
          () => action(data),
          () => formRef.current?.reset(),
        )
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="ops-area">{t('area')}</Label>
        <select
          id="ops-area"
          name="areaId"
          required
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
        >
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="ops-max-pages">{t('maxPages')}</Label>
        <Input
          id="ops-max-pages"
          name="maxPages"
          type="number"
          min={1}
          max={100000}
          inputMode="numeric"
        />
      </div>
      <fieldset className="space-y-2 md:col-span-2">
        <legend className="text-sm font-medium">{t('sources')}</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {sources.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="sourceIds"
                value={s.id}
                disabled={!s.enabled}
                className="h-4 w-4"
              />
              <span className={s.enabled ? '' : 'text-muted-foreground'}>{s.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-4 md:col-span-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="dryRun" defaultChecked className="h-4 w-4" />
          {t('dryRun')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="force" className="h-4 w-4" />
          {t('force')}
        </label>
        <Button type="submit" disabled={pending} className="ml-auto">
          {t('submit')}
        </Button>
      </div>
    </form>
  )
}
