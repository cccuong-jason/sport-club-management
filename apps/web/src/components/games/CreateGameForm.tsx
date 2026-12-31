'use client'

import { Icon } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import type { HostReliability } from '@scm/contract'
import { createGameAction } from '@/app/[locale]/(main)/games/actions'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { Dock } from '@/components/layout/parts'
import { useActionToast } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import { formatVnd } from '@/lib/format'
import { readDraft, type GameDraft } from './game-draft'
import { GamePreview } from './GamePreview'
import { Stepper } from './Stepper'

/*
 * The create-game form (ADR 0053, 0078; styles/schedule.css): the stage of the chosen sport, a panel per
 * question, the card other players will see, kept up to date from the form itself, and the dock. Plain fields posted to one server action; what core refuses comes back as a code.
 */

type Option = { id: string; label: string }
type LevelPick = 'any' | 'mine' | 'strong' | 'custom'

const BANDS = [1, 2, 3, 4, 5]
/** "Good players": from the middle of the scale up. */
const STRONG_FROM = 3

function Field({
  id,
  label,
  hint,
  className,
  children,
}: {
  id: string
  label: string
  hint?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="form-label">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="form-hint mt-1.5">
          {hint}
        </p>
      )}
    </div>
  )
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="panel space-y-4">
      <h2 id={id} className="panel-title">
        {title}
      </h2>
      {children}
    </section>
  )
}

function Options({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="form-label">{legend}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  )
}

/** One choice as a filled block; the chosen one is inverted. */
function Choice({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & React.ComponentProps<'input'>) {
  return (
    <label className="option">
      <input type="radio" {...input} />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  )
}

export function CreateGameForm({
  sports,
  formats,
  positions,
  stages,
  limits,
  defaultDate,
  defaultSport = sports[0]?.id ?? '',
  venue,
  defaultAddress,
  defaultBands,
  hasAccount,
  me,
  club,
  level,
  now,
}: {
  sports: (Option & { formats: string[]; positions: boolean })[]
  formats: (Option & { hint: string })[]
  positions: Option[]
  /** The page's stage, by sport: its title and who plays it. */
  stages: Record<string, ReactNode>
  limits: {
    capacityMin: number
    capacityMax: number
    positionMax: number
    cutoffMax: number
    cutoffDefault: number
    priceMax: number
  }
  defaultDate: string
  defaultSport?: string
  /** A venue of the directory, chosen before; writing another name lets go of it. */
  venue?: { id: string; name: string } | null
  defaultAddress?: string
  /** The level somebody already asked for. */
  defaultBands?: readonly [number, number]
  hasAccount: boolean
  /** The organiser, and their record as a host; null when it is not known. */
  me: { name: string; reliability: HostReliability | null }
  club: { name: string } | null
  /** The organiser's settled level and the sports it counts for. */
  level: { band: number; sports: readonly string[] } | null
  now: number
}) {
  const t = useTranslations('GameForm')
  const tGame = useTranslations('GameDetail')
  const show = useActionToast()
  const router = useRouter()
  const form = useRef<HTMLFormElement>(null)
  const [pending, setPending] = useState(false)
  const [forClub, setForClub] = useState(false)
  const [byPosition, setByPosition] = useState(true)
  const [levelPick, setLevelPick] = useState<LevelPick>(defaultBands ? 'custom' : 'any')
  const [draft, setDraft] = useState<GameDraft>({
    sport: defaultSport,
    format: 'open_session',
    date: defaultDate,
    time: '18:00',
    endTime: '20:00',
    venue: venue?.name ?? '',
    note: '',
    levelMin: defaultBands?.[0] ?? 1,
    levelMax: defaultBands?.[1] ?? 5,
    capacity: 8,
    taken: 0,
    placesLeft: 8,
    positions: [],
    joinMode: 'instant',
    price: 0,
  })

  const { sport, format, price } = draft
  const current = sports.find((s) => s.id === sport)
  const allowed = formats.filter((f) => current?.formats.includes(f.id))
  const positioned = format === 'fill_in' && !!current?.positions && byPosition
  const mine = level?.sports.includes(sport) ? level.band : null
  // "My level" is only offered for a sport the level is about.
  const pick = levelPick === 'mine' && mine === null ? 'any' : levelPick
  const band =
    pick === 'mine'
      ? [mine!, mine!]
      : pick === 'strong'
        ? [STRONG_FROM, 5]
        : pick === 'any' && [1, 5]

  const read = () => {
    if (form.current)
      setDraft(
        readDraft(
          new FormData(form.current),
          positions.map((p) => p.id),
        ),
      )
  }
  // Fields come and go with these answers (and a browser may restore old ones): read them again.
  useEffect(read, [sport, format, positioned, pick, positions])

  const submit = async (fd: FormData) => {
    setPending(true)
    try {
      const r = await createGameAction(fd)
      show(r)
      if (r.success && r.gameId) router.push(`/games/${r.gameId}`)
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      ref={form}
      action={submit}
      onSubmit={(e) => {
        // Not through `action`: React would then empty the form, also when core refuses it.
        e.preventDefault()
        if (!pending) void submit(new FormData(e.currentTarget))
      }}
      onChange={read}
      className="game-new bleed"
    >
      <Fragment key={sport}>{stages[sport]}</Fragment>
      <div className="with-dock">
        <div className="panels">
          <fieldset className="panel sport-picks-group">
            <legend className="sr-only">{t('sport')}</legend>
            <div className="sport-picks">
              {sports.map((s) => (
                <label key={s.id} className="sport-pick" style={sportStyle(s.id)}>
                  <input
                    type="radio"
                    name="sport"
                    value={s.id}
                    defaultChecked={s.id === defaultSport}
                  />
                  <SportBall sport={s.id} size={88} />
                  <span>{s.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <Part id="where" title={t('sections.where')}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1.4fr_1fr_1fr]">
              <Field id="date" label={t('date')} className="col-span-2 sm:col-span-1">
                <input
                  id="date"
                  name="date"
                  type="date"
                  required
                  defaultValue={defaultDate}
                  className="field"
                />
              </Field>
              <Field id="startTime" label={t('startTime')}>
                <input
                  id="startTime"
                  name="startTime"
                  type="time"
                  required
                  defaultValue="18:00"
                  className="field"
                />
              </Field>
              <Field id="endTime" label={t('endTime')}>
                <input
                  id="endTime"
                  name="endTime"
                  type="time"
                  required
                  defaultValue="20:00"
                  className="field"
                />
              </Field>
            </div>
            <Field id="venueName" label={t('venueName')}>
              <input
                id="venueName"
                name="venueName"
                required
                minLength={2}
                maxLength={120}
                defaultValue={venue?.name}
                className="field"
              />
              {venue && draft.venue === venue.name && (
                <input type="hidden" name="venueId" value={venue.id} />
              )}
            </Field>
            <Field id="venueAddress" label={t('venueAddress')}>
              <input
                id="venueAddress"
                name="venueAddress"
                maxLength={200}
                defaultValue={defaultAddress}
                className="field"
              />
            </Field>
          </Part>

          <Part id="places" title={t('sections.places')}>
            <Options legend={t('format')}>
              {allowed.map((f) => (
                <Choice
                  key={f.id}
                  name="format"
                  value={f.id}
                  defaultChecked={f.id === 'open_session'}
                  label={f.label}
                  hint={f.hint}
                />
              ))}
            </Options>
            {format === 'fill_in' && current?.positions && (
              <label className="check">
                <input
                  type="checkbox"
                  name="byPosition"
                  checked={byPosition}
                  onChange={(e) => setByPosition(e.target.checked)}
                />
                {t('byPosition')}
              </label>
            )}
            {positioned ? (
              <fieldset>
                <legend className="form-label">{t('positions')}</legend>
                <p className="form-hint mb-3">{t('positionsHint')}</p>
                <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
                  {positions.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3">
                      <label htmlFor={`pos_${p.id}`} className="font-medium">
                        {p.label}
                      </label>
                      <Stepper
                        id={`pos_${p.id}`}
                        small
                        min={0}
                        max={limits.positionMax}
                        defaultValue={p.id === 'mf' || p.id === 'fw' ? 1 : 0}
                        less={t('fewer', { what: p.label })}
                        more={t('more', { what: p.label })}
                      />
                    </div>
                  ))}
                </div>
              </fieldset>
            ) : (
              <Field id="capacity" label={t('capacity')} hint={t('capacityHint')}>
                <Stepper
                  // Each kind of game starts from its own usual number.
                  key={format}
                  id="capacity"
                  min={limits.capacityMin}
                  max={limits.capacityMax}
                  defaultValue={format === 'fill_in' ? 2 : 8}
                  less={t('fewer', { what: t('capacity') })}
                  more={t('more', { what: t('capacity') })}
                  describedBy="capacity-hint"
                />
              </Field>
            )}
            <label className="check">
              <input type="checkbox" name="organiserPlays" />
              {t('organiserPlays')}
            </label>
          </Part>

          <Part id="who" title={t('sections.who')}>
            <Options legend={t('level')}>
              {(['any', ...(mine ? (['mine'] as const) : []), 'strong', 'custom'] as const).map(
                (p) => (
                  <Choice
                    key={p}
                    name="levelPick"
                    value={p}
                    checked={pick === p}
                    onChange={() => setLevelPick(p)}
                    label={t(`levels.${p}`)}
                    hint={
                      p === 'mine'
                        ? t('band', { band: mine! })
                        : p === 'strong'
                          ? t('bandUp', { band: STRONG_FROM })
                          : undefined
                    }
                  />
                ),
              )}
            </Options>
            {band ? (
              <>
                <input type="hidden" name="levelMin" value={band[0]} />
                <input type="hidden" name="levelMax" value={band[1]} />
              </>
            ) : (
              <div className="grid max-w-md grid-cols-2 gap-2">
                {(['levelMin', 'levelMax'] as const).map((id) => (
                  <Field key={id} id={id} label={t(id)}>
                    <select
                      id={id}
                      name={id}
                      defaultValue={
                        defaultBands?.[id === 'levelMin' ? 0 : 1] ?? (id === 'levelMin' ? 1 : 5)
                      }
                      className="field"
                    >
                      {BANDS.map((b) => (
                        <option key={b} value={b}>
                          {t('band', { band: b })}
                        </option>
                      ))}
                    </select>
                  </Field>
                ))}
              </div>
            )}
            <Options legend={t('genderMix')}>
              {(['', 'mixed', 'men', 'women'] as const).map((g) => (
                <Choice
                  key={g || 'any'}
                  name="genderMix"
                  value={g}
                  defaultChecked={g === ''}
                  label={t(`gender.${g || 'any'}`)}
                />
              ))}
            </Options>
          </Part>

          <Part id="money" title={t('sections.money')}>
            <Field id="pricePerPerson" label={t('price')} hint={t('priceHint')}>
              <input
                id="pricePerPerson"
                name="pricePerPerson"
                type="number"
                inputMode="numeric"
                min={0}
                max={limits.priceMax}
                step={1000}
                defaultValue={0}
                className="field max-w-56"
                aria-describedby="pricePerPerson-hint"
              />
            </Field>
            {price > 0 && !hasAccount && (
              <fieldset className="space-y-4">
                <legend className="sr-only">{t('account')}</legend>
                <div>
                  <p aria-hidden className="font-semibold">
                    {t('account')}
                  </p>
                  <p className="form-hint">{t('accountHint')}</p>
                </div>
                <Field id="bankBin" label={t('bankBin')} hint={t('bankBinHint')}>
                  <input
                    id="bankBin"
                    name="bankBin"
                    required
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    className="field max-w-40"
                    aria-describedby="bankBin-hint"
                  />
                </Field>
                <Field id="accountNumber" label={t('accountNumber')}>
                  <input
                    id="accountNumber"
                    name="accountNumber"
                    required
                    pattern="[0-9A-Za-z]{4,19}"
                    className="field max-w-64"
                  />
                </Field>
                <Field id="accountName" label={t('accountName')}>
                  <input
                    id="accountName"
                    name="accountName"
                    required
                    maxLength={50}
                    className="field max-w-sm uppercase"
                  />
                </Field>
              </fieldset>
            )}
          </Part>

          <Part id="words" title={t('sections.words')}>
            <Field id="note" label={t('note')} hint={t('noteHint')}>
              <textarea
                id="note"
                name="note"
                maxLength={500}
                rows={3}
                className="field"
                aria-describedby="note-hint"
              />
            </Field>
          </Part>

          <details
            className="panel more-rules group"
            // A field that is wrong must be seen: the browser cannot point into a closed part.
            onInvalidCapture={(e) => (e.currentTarget.open = true)}
          >
            <summary>
              <span className="min-w-0">
                <span className="panel-title block">{t('sections.rules')}</span>
                <span className="form-hint block">{t('rulesHint')}</span>
              </span>
              <Icon
                name="down"
                className="size-6 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              />
            </summary>
            <div className="mt-5 space-y-5">
              <Options legend={t('joinMode')}>
                {(['instant', 'request'] as const).map((m) => (
                  <Choice
                    key={m}
                    name="joinMode"
                    value={m}
                    defaultChecked={m === 'instant'}
                    label={t(`joinModes.${m}`)}
                    hint={t(`joinModeHints.${m}`)}
                  />
                ))}
              </Options>
              <Field id="leaveCutoffHours" label={t('cutoff')} hint={t('cutoffHint')}>
                <Stepper
                  id="leaveCutoffHours"
                  small
                  min={0}
                  max={limits.cutoffMax}
                  defaultValue={limits.cutoffDefault}
                  less={t('fewer', { what: t('hours') })}
                  more={t('more', { what: t('hours') })}
                  describedBy="leaveCutoffHours-hint"
                />
              </Field>
              <Options legend={t('visibility')}>
                {(['public', 'unlisted'] as const).map((v) => (
                  <Choice
                    key={v}
                    name="visibility"
                    value={v}
                    defaultChecked={v === 'public'}
                    label={t(`visibilities.${v}`)}
                  />
                ))}
              </Options>
              {club && (
                <label className="check">
                  <input
                    type="checkbox"
                    name="forClub"
                    checked={forClub}
                    onChange={(e) => setForClub(e.target.checked)}
                  />
                  {t('forClub', { club: club.name })}
                </label>
              )}
            </div>
          </details>
        </div>
        <div className="form-side">
          <section aria-labelledby="preview" className="form-preview">
            <h2 id="preview" className="panels-title">
              {t('preview')}
            </h2>
            <GamePreview
              draft={draft}
              sportName={current?.label ?? sport}
              host={forClub && club ? { ...me, name: club.name } : me}
              now={now}
            />
          </section>
          <Dock
            label={tGame('dock')}
            fact={{
              value: price > 0 ? formatVnd(price) : tGame('priceFree'),
              label: tGame('priceLabel'),
            }}
          >
            <button type="submit" disabled={pending} className="btn btn-primary">
              {pending ? t('creating') : t('submit')}
            </button>
          </Dock>
        </div>
      </div>
    </form>
  )
}
