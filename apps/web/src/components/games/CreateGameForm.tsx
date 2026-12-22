'use client'

import { useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { createGameAction } from '@/app/[locale]/(main)/games/actions'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useActionToast } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import { cn } from '@/lib/utils'
import { buttonStyles } from './button-styles'

type Option = { id: string; label: string }

const select =
  'flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
// Calm (DESIGN.md 5.1): filled choices; a ring marks the checked one, an outline the focused one.
const picked =
  'cursor-pointer rounded-lg bg-surface-raised text-sm hover:bg-muted has-[:checked]:font-semibold has-[:checked]:ring-2 has-[:checked]:ring-action-ink has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring'
const choice = `inline-flex min-h-11 items-center gap-2 px-3 ${picked}`
const radio = 'size-4 accent-[hsl(var(--action-ink))]'

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium leading-none">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}

/** A numbered step: the number in a filled dot, the title as the group's heading. */
function Step({ id, n, title }: { id: string; n: number; title: string }) {
  return (
    <h2 id={id} className="flex items-center gap-2.5 text-base font-semibold">
      <span
        aria-hidden
        className="grid size-7 shrink-0 place-items-center bg-surface-raised text-sm tabular-nums"
      >
        {n}
      </span>
      {title}
    </h2>
  )
}

function Group({ legend, children, hint }: { legend: string; children: ReactNode; hint?: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  )
}

/**
 * The create-game form (ADR 0053). Plain inputs posted to one server action; what core refuses
 * comes back as a result code. Positions replace the place count for a fill-in on a pitch.
 */
export function CreateGameForm({
  sports,
  formats,
  positions,
  limits,
  defaultDate,
  hasAccount,
  club,
}: {
  /** `icon` and `tile` (the sport's colour) are drawn on the server and passed in. */
  sports: (Option & { formats: string[]; positions: boolean; icon: ReactNode; tile: string })[]
  formats: (Option & { hint: string })[]
  positions: Option[]
  limits: {
    capacityMin: number
    capacityMax: number
    positionMax: number
    cutoffMax: number
    cutoffDefault: number
    priceMax: number
  }
  defaultDate: string
  hasAccount: boolean
  club: { name: string } | null
}) {
  const t = useTranslations('GameForm')
  const show = useActionToast()
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [sport, setSport] = useState(sports[0]?.id ?? '')
  const [format, setFormat] = useState('open_session')
  const [byPosition, setByPosition] = useState(true)
  const [price, setPrice] = useState(0)
  const current = sports.find((s) => s.id === sport)
  const allowed = formats.filter((f) => current?.formats.includes(f.id))
  const positioned = format === 'fill_in' && !!current?.positions && byPosition

  return (
    <form
      className="max-w-2xl space-y-10"
      action={async (fd) => {
        setPending(true)
        try {
          const r = await createGameAction(fd)
          show(r)
          if (r.success && r.gameId) router.push(`/games/${r.gameId}`)
        } finally {
          setPending(false)
        }
      }}
    >
      <section aria-labelledby="what" className="space-y-4 rounded-2xl bg-surface p-4 sm:p-6">
        <Step id="what" n={1} title={t('sections.what')} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('sport')}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {sports.map((s) => (
              <label key={s.id} className={cn('flex min-h-14 items-center gap-2.5 p-2', picked)}>
                <input
                  type="radio"
                  name="sport"
                  value={s.id}
                  checked={sport === s.id}
                  onChange={() => setSport(s.id)}
                  className="sr-only"
                />
                <span
                  aria-hidden
                  className={cn(
                    'grid size-10 shrink-0 place-items-center rounded-md text-board-foreground',
                    s.tile,
                  )}
                >
                  {s.icon}
                </span>
                <span className="min-w-0 break-words leading-tight">{s.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Group legend={t('format')}>
          {allowed.map((f) => (
            <label key={f.id} className={cn(choice, 'flex-col items-start py-2')}>
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="format"
                  value={f.id}
                  checked={format === f.id}
                  onChange={() => setFormat(f.id)}
                  className={radio}
                />
                {f.label}
              </span>
              <span className="text-xs font-normal text-muted-foreground">{f.hint}</span>
            </label>
          ))}
        </Group>
        {format === 'fill_in' && current?.positions && (
          <label className={choice}>
            <input
              type="checkbox"
              name="byPosition"
              checked={byPosition}
              onChange={(e) => setByPosition(e.target.checked)}
              className={radio}
            />
            {t('byPosition')}
          </label>
        )}
        {positioned ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('positions')}</legend>
            <p className="text-xs text-muted-foreground">{t('positionsHint')}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {positions.map((p) => (
                <Field key={p.id} id={`pos_${p.id}`} label={p.label}>
                  <Input
                    id={`pos_${p.id}`}
                    name={`pos_${p.id}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={limits.positionMax}
                    defaultValue={p.id === 'mf' || p.id === 'fw' ? 1 : 0}
                  />
                </Field>
              ))}
            </div>
          </fieldset>
        ) : (
          <Field id="capacity" label={t('capacity')} hint={t('capacityHint')}>
            <Input
              id="capacity"
              name="capacity"
              type="number"
              inputMode="numeric"
              required
              min={limits.capacityMin}
              max={limits.capacityMax}
              defaultValue={format === 'fill_in' ? 2 : 8}
              className="max-w-32"
              aria-describedby="capacity-hint"
            />
          </Field>
        )}
      </section>

      <section aria-labelledby="where" className="space-y-4 rounded-2xl bg-surface p-4 sm:p-6">
        <Step id="where" n={2} title={t('sections.where')} />
        <Field id="venueName" label={t('venueName')}>
          <Input id="venueName" name="venueName" required minLength={2} maxLength={120} />
        </Field>
        <Field id="venueAddress" label={t('venueAddress')}>
          <Input id="venueAddress" name="venueAddress" maxLength={200} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field id="date" label={t('date')}>
            <Input id="date" name="date" type="date" required defaultValue={defaultDate} />
          </Field>
          <Field id="startTime" label={t('startTime')}>
            <Input id="startTime" name="startTime" type="time" required defaultValue="18:00" />
          </Field>
          <Field id="endTime" label={t('endTime')}>
            <Input id="endTime" name="endTime" type="time" required defaultValue="20:00" />
          </Field>
        </div>
      </section>

      <section aria-labelledby="who" className="space-y-4 rounded-2xl bg-surface p-4 sm:p-6">
        <Step id="who" n={3} title={t('sections.who')} />
        <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
          <Field id="levelMin" label={t('levelMin')}>
            <select id="levelMin" name="levelMin" defaultValue="1" className={select}>
              {[1, 2, 3, 4, 5].map((b) => (
                <option key={b} value={b}>
                  {t('band', { band: b })}
                </option>
              ))}
            </select>
          </Field>
          <Field id="levelMax" label={t('levelMax')}>
            <select id="levelMax" name="levelMax" defaultValue="5" className={select}>
              {[1, 2, 3, 4, 5].map((b) => (
                <option key={b} value={b}>
                  {t('band', { band: b })}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Group legend={t('genderMix')}>
          {(['', 'mixed', 'men', 'women'] as const).map((g) => (
            <label key={g || 'any'} className={choice}>
              <input
                type="radio"
                name="genderMix"
                value={g}
                defaultChecked={g === ''}
                className={radio}
              />
              {t(`gender.${g || 'any'}`)}
            </label>
          ))}
        </Group>
        <label className={choice}>
          <input type="checkbox" name="organiserPlays" className={radio} />
          {t('organiserPlays')}
        </label>
      </section>

      <section aria-labelledby="rules" className="space-y-4 rounded-2xl bg-surface p-4 sm:p-6">
        <Step id="rules" n={4} title={t('sections.rules')} />
        <Group legend={t('joinMode')}>
          {(['instant', 'request'] as const).map((m) => (
            <label key={m} className={cn(choice, 'flex-col items-start py-2')}>
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="joinMode"
                  value={m}
                  defaultChecked={m === 'instant'}
                  className={radio}
                />
                {t(`joinModes.${m}`)}
              </span>
              <span className="text-xs font-normal text-muted-foreground">
                {t(`joinModeHints.${m}`)}
              </span>
            </label>
          ))}
        </Group>
        <Field id="leaveCutoffHours" label={t('cutoff')} hint={t('cutoffHint')}>
          <Input
            id="leaveCutoffHours"
            name="leaveCutoffHours"
            type="number"
            inputMode="numeric"
            min={0}
            max={limits.cutoffMax}
            defaultValue={limits.cutoffDefault}
            className="max-w-32"
            aria-describedby="leaveCutoffHours-hint"
          />
        </Field>
        <Group legend={t('visibility')}>
          {(['public', 'unlisted'] as const).map((v) => (
            <label key={v} className={choice}>
              <input
                type="radio"
                name="visibility"
                value={v}
                defaultChecked={v === 'public'}
                className={radio}
              />
              {t(`visibilities.${v}`)}
            </label>
          ))}
        </Group>
        {club && (
          <label className={choice}>
            <input type="checkbox" name="forClub" className={radio} />
            {t('forClub', { club: club.name })}
          </label>
        )}
      </section>

      <section aria-labelledby="money" className="space-y-4 rounded-2xl bg-surface p-4 sm:p-6">
        <Step id="money" n={5} title={t('sections.money')} />
        <Field id="pricePerPerson" label={t('price')} hint={t('priceHint')}>
          <Input
            id="pricePerPerson"
            name="pricePerPerson"
            type="number"
            inputMode="numeric"
            min={0}
            max={limits.priceMax}
            step={1000}
            value={price}
            onChange={(e) => setPrice(Number(e.target.value) || 0)}
            className="max-w-48"
            aria-describedby="pricePerPerson-hint"
          />
        </Field>
        {price > 0 && !hasAccount && (
          <fieldset className="space-y-3 rounded-xl bg-surface-raised p-4">
            <legend className="px-1 text-sm font-medium">{t('account')}</legend>
            <p className="text-xs text-muted-foreground">{t('accountHint')}</p>
            <Field id="bankBin" label={t('bankBin')} hint={t('bankBinHint')}>
              <Input
                id="bankBin"
                name="bankBin"
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                className="max-w-40"
                aria-describedby="bankBin-hint"
              />
            </Field>
            <Field id="accountNumber" label={t('accountNumber')}>
              <Input
                id="accountNumber"
                name="accountNumber"
                required
                pattern="[0-9A-Za-z]{4,19}"
                className="max-w-64"
              />
            </Field>
            <Field id="accountName" label={t('accountName')}>
              <Input
                id="accountName"
                name="accountName"
                required
                maxLength={50}
                className="max-w-sm uppercase"
              />
            </Field>
          </fieldset>
        )}
      </section>

      <section className="space-y-4 rounded-2xl bg-surface p-4 sm:p-6">
        <Field id="note" label={t('note')}>
          <Textarea id="note" name="note" maxLength={500} rows={3} />
        </Field>
      </section>

      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        {pending ? t('creating') : t('submit')}
      </button>
    </form>
  )
}
