'use client'

import { useTranslations } from 'next-intl'
import { useMemo, useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useActionToast } from '@/hooks/use-action'
import type { ActionResult } from '@/lib/action-result'

/*
 * Config editor of the ops portal (ADR 0044). Every leaf of the effective document is a field;
 * maps whose keys are data (hosts, source ids) and empty objects are edited as JSON. "Check"
 * validates on the server and shows either the diff or each field's errors in place; publish is
 * enabled once the current document has been checked.
 */

export type ConfigField = {
  /** Path segments (keys may contain dots, e.g. host names). */
  segments: string[]
  kind: 'number' | 'boolean' | 'string' | 'json'
  value: unknown
}

type Issue = { path: string; code: string; params: Record<string, string | number> }
type Change = { path: string; before?: unknown; after?: unknown }
type Preview =
  | { ok: true; changes: Change[]; baseVersion: number }
  | { ok: false; code: string; issues: Issue[] }

const KNOWN_ISSUES = new Set([
  'invalid_type',
  'too_small',
  'too_big',
  'invalid_format',
  'invalid_value',
  'unrecognized_keys',
  'not_multiple_of',
  'not_json',
])
const KNOWN_RULES = new Set([
  'weights_sum_to_one',
  'steps_ascending_open_ended',
  'auto_merge_above_review',
  'five_field_cron',
  'ascending',
])

const pathOf = (segments: string[]) => segments.join('.')
const show = (v: unknown) => (v === undefined ? '' : JSON.stringify(v))

function initial(f: ConfigField): string | boolean {
  if (f.kind === 'boolean') return f.value === true
  if (f.kind === 'json') return JSON.stringify(f.value, null, 2)
  return f.value === null || f.value === undefined ? '' : String(f.value)
}

function setAt(doc: Record<string, unknown>, segments: string[], value: unknown) {
  let node = doc
  for (const s of segments.slice(0, -1)) {
    const next = node[s]
    if (next === null || typeof next !== 'object' || Array.isArray(next)) node[s] = {}
    node = node[s] as Record<string, unknown>
  }
  node[segments.at(-1)!] = value
}

export function ConfigEditor({
  moduleId,
  fields,
  base,
  version,
  canEdit,
  preview,
  publish,
}: {
  moduleId: string
  fields: ConfigField[]
  /** The effective document the fields start from. */
  base: Record<string, unknown>
  version: number
  canEdit: boolean
  preview: (moduleId: string, document: unknown) => Promise<Preview>
  publish: (
    moduleId: string,
    input: { document: unknown; note: string; baseVersion: number },
  ) => Promise<ActionResult>
}) {
  const t = useTranslations('Ops.config')
  const toast = useActionToast()
  const [values, setValues] = useState(() =>
    Object.fromEntries(fields.map((f) => [pathOf(f.segments), initial(f)])),
  )
  const [note, setNote] = useState('')
  const [checked, setChecked] = useState<Preview | null>(null)
  const [localIssues, setLocalIssues] = useState<Issue[]>([])
  const [pending, start] = useTransition()

  const issues = checked && !checked.ok ? [...localIssues, ...checked.issues] : localIssues
  const fieldPaths = useMemo(() => fields.map((f) => pathOf(f.segments)), [fields])
  const issuesFor = (p: string) => issues.filter((i) => i.path === p || i.path.startsWith(`${p}.`))
  const unplaced = issues.filter(
    (i) => !fieldPaths.some((p) => i.path === p || i.path.startsWith(`${p}.`)),
  )

  const message = (i: Issue) => {
    if (i.code === 'custom') {
      const rule = String(i.params.rule ?? '')
      return KNOWN_RULES.has(rule) ? t(`rules.${rule}` as 'rules.ascending') : t('rules.unknown')
    }
    if (!KNOWN_ISSUES.has(i.code)) return t('issues.unknown')
    return t(`issues.${i.code}` as 'issues.too_small', {
      minimum: String(i.params.minimum ?? ''),
      maximum: String(i.params.maximum ?? ''),
      expected: String(i.params.expected ?? ''),
      values: String(i.params.values ?? ''),
      keys: String(i.params.keys ?? ''),
      format: String(i.params.format ?? ''),
      divisor: String(i.params.divisor ?? ''),
    })
  }

  function documentOf(): { doc: Record<string, unknown>; problems: Issue[] } {
    const doc = structuredClone(base)
    const problems: Issue[] = []
    for (const f of fields) {
      const p = pathOf(f.segments)
      const raw = values[p]
      let v: unknown
      if (f.kind === 'boolean') v = raw === true
      else if (f.kind === 'number') v = String(raw).trim() === '' ? null : Number(raw)
      else if (f.kind === 'string') v = String(raw)
      else {
        try {
          v = JSON.parse(String(raw))
        } catch {
          problems.push({ path: p, code: 'not_json', params: {} })
          continue
        }
      }
      setAt(doc, f.segments, v)
    }
    return { doc, problems }
  }

  const edit = (p: string, v: string | boolean) => {
    setValues((s) => ({ ...s, [p]: v }))
    setChecked(null)
  }

  const check = () =>
    start(async () => {
      const { doc, problems } = documentOf()
      setLocalIssues(problems)
      if (problems.length > 0) {
        setChecked(null)
        return
      }
      setChecked(await preview(moduleId, doc))
    })

  const doPublish = () =>
    start(async () => {
      const { doc } = documentOf()
      const r = await publish(moduleId, { document: doc, note, baseVersion: version })
      toast(r)
      if (r.success) {
        setChecked(null)
        setNote('')
      }
    })

  return (
    <div className="space-y-6">
      {unplaced.length > 0 && (
        <ul
          role="alert"
          className="space-y-1 rounded-md border border-destructive p-3 text-sm text-destructive"
        >
          {unplaced.map((i) => (
            <li key={`${i.path}|${i.code}`}>
              <span className="font-mono">{i.path || t('document')}</span>: {message(i)}
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {fields.map((f) => {
          const p = pathOf(f.segments)
          const id = `cfg-${p.replace(/[^A-Za-z0-9_-]/g, '-')}`
          const own = issuesFor(p)
          const errId = own.length > 0 ? `${id}-err` : undefined
          const v = values[p]
          return (
            <div key={p} className={f.kind === 'json' ? 'space-y-1 lg:col-span-2' : 'space-y-1'}>
              {f.kind === 'boolean' ? (
                <label htmlFor={id} className="flex items-center gap-2 text-sm">
                  <input
                    id={id}
                    type="checkbox"
                    className="h-4 w-4"
                    checked={v === true}
                    disabled={!canEdit}
                    aria-describedby={errId}
                    onChange={(e) => edit(p, e.target.checked)}
                  />
                  <span className="font-mono">{p}</span>
                </label>
              ) : (
                <>
                  <Label htmlFor={id} className="font-mono text-xs">
                    {p}
                  </Label>
                  {f.kind === 'json' ? (
                    <Textarea
                      id={id}
                      value={String(v)}
                      rows={Math.min(12, String(v).split('\n').length + 1)}
                      className="font-mono text-xs"
                      readOnly={!canEdit}
                      aria-invalid={own.length > 0}
                      aria-describedby={errId}
                      onChange={(e) => edit(p, e.target.value)}
                    />
                  ) : (
                    <Input
                      id={id}
                      value={String(v)}
                      type={f.kind === 'number' ? 'number' : 'text'}
                      step={f.kind === 'number' ? 'any' : undefined}
                      readOnly={!canEdit}
                      aria-invalid={own.length > 0}
                      aria-describedby={errId}
                      onChange={(e) => edit(p, e.target.value)}
                    />
                  )}
                </>
              )}
              {own.length > 0 && (
                <ul id={errId} className="text-xs text-destructive">
                  {own.map((i) => (
                    <li key={`${i.path}|${i.code}`}>
                      {i.path !== p && (
                        <span className="font-mono">{i.path.slice(p.length + 1)}: </span>
                      )}
                      {message(i)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </div>

      {canEdit && (
        <div className="space-y-4 rounded-md border p-4">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={check} disabled={pending}>
              {t('check')}
            </Button>
          </div>
          {checked?.ok && (
            <section aria-live="polite" className="space-y-3">
              <h3 className="text-sm font-semibold">
                {t('diffTitle', { count: checked.changes.length })}
              </h3>
              {checked.changes.length > 0 && (
                <ul className="space-y-1 font-mono text-xs">
                  {checked.changes.map((c) => (
                    <li key={c.path} className="break-all">
                      {c.path}: <span className="text-muted-foreground">{show(c.before)}</span>{' '}
                      {'->'} <span className="font-semibold">{show(c.after)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {checked.baseVersion !== version && (
                <p className="text-sm text-destructive">{t('stale')}</p>
              )}
              <div className="space-y-1">
                <Label htmlFor="cfg-note">{t('note')}</Label>
                <Input
                  id="cfg-note"
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              <Button
                type="button"
                onClick={doPublish}
                disabled={pending || checked.changes.length === 0}
              >
                {t('publish')}
              </Button>
            </section>
          )}
          {checked && !checked.ok && checked.code !== 'opsConfigInvalid' && (
            <p role="alert" className="text-sm text-destructive">
              {t('checkFailed')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
