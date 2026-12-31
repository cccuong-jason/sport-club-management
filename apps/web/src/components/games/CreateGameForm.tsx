'use client'

import type { GamePosition } from '@scm/contract'
import { useLocale, useTranslations } from 'next-intl'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createGameAction } from '@/app/[locale]/(main)/games/actions'
import { Icon } from '@/components/icons/Icon'
import type { IconId } from '@/components/icons/icons'
import { Dock } from '@/components/layout/parts'
import { Choice } from '@/components/play/Choice'
import { Field } from '@/components/play/Field'
import { courtStyle } from '@/components/play/Court'
import type { LevelBand } from '@/components/play/LevelPicture'
import { Steps } from '@/components/play/Steps'
import { SportBall } from '@/components/sport-art/SportArt'
import { useActionMessage, useActionToast } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import type { ActionResult } from '@/lib/action-result'
import type { Point } from '@/lib/distance'
import { formatDayMonth, formatVnd, formatWeekdayName } from '@/lib/format'
import { clock, endOf } from '@/lib/play-time'
import { Count } from './Count'
import { FormPanel } from './FormPanel'
import {
  clashOf,
  errorsOf,
  formOf,
  hourOf,
  placesOf,
  priceOf,
  startDraft,
  startOf,
  STEPS,
  withFormat,
  withSport,
  type Busy,
  type Errors,
  type GameDraft,
  type Limits,
  type Step,
} from './game-draft'
import { useSteps } from './use-steps'

/*
 * Opening a game (ADR 0053, 0079): five steps over one draft, so nothing is lost on the way back; the last
 * one shows the card other players will see. What core refuses comes back as a code.
 */

const LeaveDialog = lazy(() => import('./LeaveDialog'))

const later = () => import('./later-steps')
const LineUp = lazy(() => later().then((m) => ({ default: m.LineUp })))
const LevelPick = lazy(() => later().then((m) => ({ default: m.LevelPick })))
const GamePreview = lazy(() => later().then((m) => ({ default: m.GamePreview })))
const PositionCourt = lazy(() => later().then((m) => ({ default: m.PositionCourt })))
const VenueStep = lazy(() => later().then((m) => ({ default: m.VenueStep })))
const WhenStep = lazy(() => later().then((m) => ({ default: m.WhenStep })))

type Option = { id: string; label: string }

/** The step where a refusal of the server can be put right. */
const REFUSED_AT: Record<string, Step> = {
  gamesTimeInvalid: 'when',
  gamesAccountInvalid: 'who',
  gamesPaymentAccountRequired: 'who',
}

export function CreateGameForm({
  brand,
  sports,
  limits,
  today,
  lastDay,
  defaultDate,
  defaultSport = sports[0]?.id ?? '',
  venue = null,
  area = null,
  defaultAddress = '',
  defaultBands,
  account,
  me,
  club,
  busy,
  now,
}: {
  brand: string
  sports: (Option & { formats: string[]; positions: boolean })[]
  limits: Limits
  /** The first and the last day a game can be opened for, "2027-01-02". */
  today: string
  lastDay: string
  defaultDate: string
  defaultSport?: string
  /** A venue of the directory, chosen before. */
  venue?: { slug: string; name: string; at: Point | null } | null
  /** The area they came with: where venues are looked for without a position. */
  area?: Point | null
  defaultAddress?: string
  /** The levels somebody already asked for. */
  defaultBands?: readonly [number, number]
  /** The end of the number of the account players pay into; null without one. */
  account: string | null
  /** The organiser's name. */
  me: string
  club: { name: string } | null
  /** What already stands in their schedule. */
  busy: readonly Busy[]
  now: number
}) {
  const t = useTranslations('GameForm')
  const tMatch = useTranslations('Match')
  const tSports = useTranslations('Sports')
  const locale = useLocale()
  const show = useActionToast()
  const message = useActionMessage()
  const router = useRouter()
  const heading = useRef<HTMLHeadingElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const [draft, setDraft] = useState<GameDraft>(() =>
    startDraft({
      sport: defaultSport,
      day: defaultDate,
      venue,
      address: defaultAddress,
      levels: defaultBands,
      cutoff: limits.cutoffDefault,
    }),
  )
  const [month, setMonth] = useState(defaultDate.slice(0, 7))
  const [dirty, setDirty] = useState(false)
  const [errors, setErrors] = useState<Errors>({})
  const [refused, setRefused] = useState<ActionResult | null>(null)
  const [pending, setPending] = useState(false)
  /** Where they were going when they were asked whether to leave. */
  const [leaving, setLeaving] = useState<string | null>(null)
  const { step: at, editing, go, back } = useSteps({ dirty, onDoor: () => setLeaving('/games') })
  const step = STEPS[at]!

  const change = (next: Partial<GameDraft>) => {
    setDirty(true)
    setErrors({})
    setRefused(null)
    setDraft((d) => ({ ...d, ...next }))
  }

  const sport = sports.find((s) => s.id === draft.sport)
  const hasPositions = !!sport?.positions
  const hasAccount = account !== null
  const places = placesOf(draft, hasPositions)
  const price = priceOf(draft)
  const wrong = (key: string | undefined) =>
    key &&
    t(`errors.${key}` as 'errors.venue', {
      min: limits.capacityMin,
      max: limits.capacityMax,
      amount: formatVnd(limits.priceMax),
    })

  // The other steps come while the first is answered.
  const here = useRef(false)
  const fetchSteps = () => later().then(() => void (here.current = true))
  // Somebody who left meanwhile is on another page, whose address is not the form's.
  const left = useRef(false)
  useEffect(() => {
    left.current = false
    fetchSteps().catch(() => undefined)
    return () => void (left.current = true)
  }, [])

  // The new step is read out, and the keyboard starts from it.
  const shown = useRef(at)
  useEffect(() => {
    if (shown.current === at) return
    shown.current = at
    setErrors({})
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [at])

  // Closing the tab and any link of the page around the form lose what was said: both ask first.
  useEffect(() => {
    if (!dirty) return
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a[href]') as HTMLAnchorElement | null
      if (!link || link.target || link.origin !== location.origin) return
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      e.stopPropagation()
      setLeaving((link.pathname + link.search).replace(new RegExp(`^/${locale}(?=/|$)`), '') || '/')
    }
    addEventListener('beforeunload', onUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      removeEventListener('beforeunload', onUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [dirty, locale])

  const close = () => (dirty ? setLeaving('/games') : router.push('/games'))
  const previous = () => (at === 0 && !editing ? close() : editing ? history.back() : back(at - 1))

  const open = async () => {
    setPending(true)
    setRefused(null)
    try {
      const r = await createGameAction(formOf(draft, { hasPositions, hasAccount }))
      if (!r.success || !r.gameId) return setRefused(r)
      show(r)
      // Before the page changes, so that the game's own links ask nothing.
      flushSync(() => setDirty(false))
      router.replace(`/games/${r.gameId}`)
    } catch {
      setRefused({ success: false, code: 'unexpected' })
    } finally {
      setPending(false)
    }
  }
  const next = () => {
    if (pending) return
    const found = errorsOf(step, draft, { now: Date.now(), limits, hasPositions, hasAccount })
    flushSync(() => setErrors(found))
    // Also what a field itself says is no day or no time.
    const first = form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong]')
    if (first) return first.focus()
    if (step === 'review') return void open()
    if (editing) return history.back()
    if (here.current) return go(at + 1)
    // On a weak connection the first step stays, with its answers, until the next one can be shown.
    setPending(true)
    fetchSteps()
      .then(
        () => left.current || go(at + 1),
        () => left.current || show({ success: false, code: 'unexpected' }),
      )
      .finally(() => setPending(false))
  }

  const clash = clashOf(draft, busy)
  const nameOf = (id: string) =>
    tSports.has(id as 'football')
      ? tSports(id as 'football')
      : (sports.find((s) => s.id === id)?.label ?? id)
  const start = startOf(draft)
  const day = `${formatWeekdayName(start, locale)} ${formatDayMonth(start, locale)}`
  const anyone = draft.levels.min === 1 && draft.levels.max === 5
  const levels = anyone
    ? tMatch('card.level.say.any').toLocaleLowerCase()
    : draft.levels.min === draft.levels.max
      ? tMatch('card.level.one', {
          min: tMatch(`levels.${draft.levels.min as LevelBand}`).toLocaleLowerCase(),
        })
      : tMatch('card.level.span', {
          min: tMatch(`levels.${draft.levels.min as LevelBand}`).toLocaleLowerCase(),
          max: tMatch(`levels.${draft.levels.max as LevelBand}`).toLocaleLowerCase(),
        })

  const main = editing
    ? t('backToReview')
    : step === 'review'
      ? t(pending ? 'creating' : 'submit')
      : step === 'who'
        ? t('toReview')
        : t('next', { step: t(`steps.${STEPS[at + 1]!}`) })

  return (
    <form
      ref={form}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        next()
      }}
      className="game-new"
    >
      <header className="form-head">
        <button type="button" aria-label={t('previous')} onClick={previous}>
          <Icon name="back" upright />
        </button>
        <p>{tMatch('steps.of', { step: at + 1, total: STEPS.length })}</p>
        <button type="button" aria-label={t('close')} onClick={close}>
          <Icon name="close" upright />
        </button>
      </header>
      <Steps
        names={STEPS.map((s) => t(`steps.${s}`))}
        current={at}
        sport={draft.sport}
        onGo={back}
      />
      <div className="form-title">
        <h1 ref={heading} tabIndex={-1}>
          {t(`title.${step}`)}
        </h1>
        <p className="lead">{t(`say.${step}`, { brand })}</p>
      </div>
      <div className="with-dock">
        <div className="panels">
          <Suspense>
            {step === 'sport' && (
              <>
                <section aria-label={t('sport')} className="panel">
                  <Choice
                    name="sport"
                    label={t('sport')}
                    value={draft.sport}
                    onPick={(id) => {
                      const formats = sports.find((s) => s.id === id)?.formats ?? []
                      change(withSport(draft, id, formats))
                    }}
                    options={sports.map((s) => ({
                      id: s.id,
                      label: s.label,
                      picture: <SportBall sport={s.id} size={48} />,
                    }))}
                  />
                </section>
                <FormPanel
                  id="format"
                  title={t('format')}
                  say={t(`formatHint.${draft.format as 'fill_in'}`)}
                >
                  <Choice
                    name="format"
                    label={t('format')}
                    value={draft.format}
                    onPick={(f) => change(withFormat(draft, f))}
                    options={(sport?.formats ?? []).map((f) => ({
                      id: f,
                      label: tMatch(`formats.${f as 'fill_in'}`),
                    }))}
                  />
                </FormPanel>
              </>
            )}

            {step === 'when' && (
              <WhenStep
                draft={draft}
                busy={busy}
                month={month}
                onMonth={setMonth}
                today={today}
                lastDay={lastDay}
                nameOf={nameOf}
                onChange={change}
              >
                {errors.time ? (
                  <p role="alert" data-wrong tabIndex={-1} className="field-error">
                    {wrong(errors.time)}
                  </p>
                ) : (
                  clash && (
                    <p role="status" className="form-note">
                      {t('clash', {
                        sport: nameOf(clash.sport).toLocaleLowerCase(),
                        time: hourOf(clash.from),
                      })}
                    </p>
                  )
                )}
              </WhenStep>
            )}

            {step === 'where' && (
              <VenueStep
                brand={brand}
                draft={draft}
                area={area}
                error={wrong(errors.venue) || undefined}
                onChange={change}
              />
            )}

            {step === 'who' && (
              <>
                <FormPanel
                  id="places"
                  title={t(places.positioned ? 'positions' : 'capacity')}
                  aside={tMatch('status.placesLeft', { count: places.left })}
                  say={t(places.positioned ? 'positionsHint' : 'capacityHint')}
                >
                  {places.positioned ? (
                    <PositionCourt
                      sport={draft.sport}
                      value={draft.positions}
                      max={limits.positionMax}
                      onChange={(positions: Record<GamePosition, number>) => change({ positions })}
                    />
                  ) : (
                    <>
                      <label htmlFor="capacity" className="sr-only">
                        {t('capacity')}
                      </label>
                      <Count
                        id="capacity"
                        value={draft.capacity}
                        onChange={(capacity) => change({ capacity })}
                        min={limits.capacityMin}
                        max={limits.capacityMax}
                        invalid={!!errors.places}
                        less={t('fewer', { what: t('capacity') })}
                        more={t('more', { what: t('capacity') })}
                      />
                      <div className="game-court" style={courtStyle(draft.sport)}>
                        <LineUp
                          sport={draft.sport}
                          format={draft.format}
                          capacity={places.capacity}
                          taken={places.taken}
                        />
                      </div>
                    </>
                  )}
                  {errors.places && (
                    <p role="alert" data-wrong tabIndex={-1} className="field-error">
                      {wrong(errors.places)}
                    </p>
                  )}
                  {draft.format === 'fill_in' && hasPositions && (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={draft.byPosition}
                        onChange={(e) => change({ byPosition: e.target.checked })}
                      />
                      {t('byPosition')}
                    </label>
                  )}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={draft.organiserPlays}
                      onChange={(e) => change({ organiserPlays: e.target.checked })}
                    />
                    {t('organiserPlays')}
                  </label>
                </FormPanel>

                <FormPanel id="level" title={t('level')} say={t('levelHint')}>
                  <LevelPick
                    sport={draft.sport}
                    value={draft.levels as { min: LevelBand; max: LevelBand }}
                    onChange={(v) => change({ levels: v })}
                  />
                  <p aria-live="polite" className="form-note">
                    {anyone ? t('levelAny') : t('levelSay', { levels })}
                  </p>
                </FormPanel>

                <FormPanel id="money" title={t('money')} say={t('moneyHint')}>
                  <Field
                    label={t('price')}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={limits.priceMax}
                    step={1000}
                    value={draft.price}
                    placeholder="0"
                    unit={t('currency')}
                    hint={price > 0 ? t('priceSay', { amount: formatVnd(price) }) : t('priceNone')}
                    error={wrong(errors.price)}
                    onChange={(e) => change({ price: e.target.value })}
                  />
                  {price > 0 &&
                    (hasAccount ? (
                      <p className="form-note">{t('accountKnown', { last: account })}</p>
                    ) : (
                      <fieldset className="form-bank">
                        <legend>{t('account')}</legend>
                        <p className="panel-say">{t('bankHint', { brand })}</p>
                        <Field
                          label={t('bankBin')}
                          hint={t('bankBinHint')}
                          error={wrong(errors.bin)}
                          inputMode="numeric"
                          maxLength={6}
                          value={draft.bank.bin}
                          onChange={(e) => change({ bank: { ...draft.bank, bin: e.target.value } })}
                        />
                        <Field
                          label={t('accountNumber')}
                          error={wrong(errors.number)}
                          maxLength={19}
                          autoComplete="off"
                          value={draft.bank.number}
                          onChange={(e) =>
                            change({ bank: { ...draft.bank, number: e.target.value } })
                          }
                        />
                        <Field
                          label={t('accountName')}
                          error={wrong(errors.name)}
                          maxLength={50}
                          autoComplete="off"
                          className="uppercase"
                          value={draft.bank.name}
                          onChange={(e) =>
                            change({ bank: { ...draft.bank, name: e.target.value } })
                          }
                        />
                      </fieldset>
                    ))}
                </FormPanel>

                <details className="panel more-rules group">
                  <summary>
                    <span className="min-w-0">
                      <span className="panel-title block">{t('rules')}</span>
                      <span className="panel-say block">{t('rulesHint')}</span>
                    </span>
                    <Icon
                      name="down"
                      className="size-6 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                    />
                  </summary>
                  <div className="form-panel mt-5">
                    <h3 className="form-label">{t('genderMix')}</h3>
                    <Choice
                      name="genderMix"
                      label={t('genderMix')}
                      look="tiles"
                      value={draft.gender || 'any'}
                      onPick={(g) => change({ gender: g === 'any' ? '' : g })}
                      options={(['any', 'mixed', 'men', 'women'] as const).map((g) => ({
                        id: g,
                        label: t(`gender.${g}`),
                      }))}
                    />
                    <h3 className="form-label">{t('joinMode')}</h3>
                    <Choice
                      name="joinMode"
                      label={t('joinMode')}
                      look="tiles"
                      value={draft.joinMode}
                      onPick={(joinMode) => change({ joinMode })}
                      options={(['instant', 'request'] as const).map((m) => ({
                        id: m,
                        label: t(`joinModes.${m}`),
                        hint: t(`joinModeHints.${m}`),
                      }))}
                    />
                    <h3 className="form-label">{t('visibility')}</h3>
                    <Choice
                      name="visibility"
                      label={t('visibility')}
                      look="tiles"
                      value={draft.visibility}
                      onPick={(visibility) => change({ visibility })}
                      options={(['public', 'unlisted'] as const).map((v) => ({
                        id: v,
                        label: t(`visibilities.${v}`),
                      }))}
                    />
                    <div>
                      <label htmlFor="cutoff" className="form-label">
                        {t('cutoff')}
                      </label>
                      <Count
                        id="cutoff"
                        value={draft.cutoff}
                        onChange={(cutoff) => change({ cutoff })}
                        min={0}
                        max={limits.cutoffMax}
                        less={t('fewer', { what: t('hours') })}
                        more={t('more', { what: t('hours') })}
                        describedBy="cutoff-hint"
                      />
                      <p id="cutoff-hint" className="field-hint">
                        {t('cutoffHint')}
                      </p>
                    </div>
                    {club && (
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={draft.forClub}
                          onChange={(e) => change({ forClub: e.target.checked })}
                        />
                        {t('forClub', { club: club.name })}
                      </label>
                    )}
                  </div>
                </details>
              </>
            )}

            {step === 'review' && (
              <>
                {refused && (
                  <div role="alert" className="panel form-refused">
                    <p>{message(refused)}</p>
                    {REFUSED_AT[refused.code] && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => go(STEPS.indexOf(REFUSED_AT[refused.code]!), true)}
                      >
                        {t('putRight')}
                      </button>
                    )}
                  </div>
                )}
                <section aria-label={t('preview')} className="form-preview">
                  <GamePreview
                    draft={draft}
                    sportName={nameOf(draft.sport)}
                    hasPositions={hasPositions}
                    host={draft.forClub && club ? club.name : me}
                    now={now}
                  />
                </section>
                <section aria-label={t('answers')} className="panel">
                  <ul className="form-answers">
                    <Answer
                      icon={<SportBall sport={draft.sport} size={28} />}
                      label={t('review.sport')}
                      value={`${sport?.label}, ${tMatch(`formats.${draft.format as 'fill_in'}`).toLocaleLowerCase()}`}
                      onEdit={() => go(0, true)}
                    />
                    <Answer
                      icon="day"
                      label={t('steps.when')}
                      value={t('review.time', {
                        day,
                        from: clock(draft.time.start),
                        to: clock(endOf(draft.time)),
                      })}
                      onEdit={() => go(1, true)}
                    />
                    <Answer
                      icon="place"
                      label={t('steps.where')}
                      value={draft.venue}
                      onEdit={() => go(2, true)}
                    />
                    <Answer
                      icon="level"
                      label={t('steps.who')}
                      value={t('review.who', { count: places.left, levels })}
                      onEdit={() => go(3, true)}
                    />
                    <Answer
                      icon="wallet"
                      label={t('money')}
                      value={
                        price > 0
                          ? t('review.price', { amount: formatVnd(price) })
                          : t('review.free')
                      }
                      onEdit={() => go(3, true)}
                    />
                  </ul>
                </section>
                <div className="panel">
                  <Field
                    as="textarea"
                    label={t('note')}
                    hint={t('noteHint')}
                    rows={2}
                    maxLength={500}
                    value={draft.note}
                    onChange={(e) => change({ note: e.target.value })}
                  />
                </div>
                <p className="form-after">{t('after')}</p>
              </>
            )}
          </Suspense>
        </div>
        <Dock label={t('dock')}>
          {at > 0 && !editing && (
            <button type="button" className="btn btn-secondary" onClick={previous}>
              {t('previous')}
            </button>
          )}
          <button type="submit" disabled={pending} className="btn btn-primary">
            {main}
          </button>
        </Dock>
      </div>
      {leaving && (
        <Suspense>
          <LeaveDialog
            onStay={() => setLeaving(null)}
            onLeave={() => {
              flushSync(() => setDirty(false))
              router.push(leaving)
            }}
          />
        </Suspense>
      )}
    </form>
  )
}

function Answer({
  icon,
  label,
  value,
  onEdit,
}: {
  icon: IconId | ReactNode
  label: string
  value: string
  onEdit: () => void
}) {
  const t = useTranslations('GameForm')
  return (
    <li>
      {typeof icon === 'string' ? <Icon name={icon as IconId} upright /> : icon}
      <p>
        <small>{label}</small>
        <b>{value}</b>
      </p>
      <button type="button" aria-label={t('editWhat', { what: label })} onClick={onEdit}>
        {t('edit')}
      </button>
    </li>
  )
}
