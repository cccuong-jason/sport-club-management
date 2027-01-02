'use client'

import { Icon } from '@/components/icons/Icon'
import { useLocale, useTranslations } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ComponentProps,
  type ComponentType,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { putOffWelcome, saveWelcome } from '@/app/[locale]/welcome/actions'
import { Court } from '@/components/brand/Court'
import type { AreaView } from '@/components/landing/view'
import { LevelPicture } from '@/components/play/LevelPicture'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { Link, useRouter } from '@/i18n/routing'
import type { CityBox } from '@/lib/cities'
import { areaAt, frameOf, layoutMap, MAP_H, MAP_W } from '@/lib/city-map'
import type { CityId, LevelId } from '@/lib/finder'
import { askPosition, pickArea, setAsked, useOrigin } from '@/lib/viewer-position'
import {
  isStep,
  NAME_MAX,
  NAME_MIN,
  nextStep,
  readDraft,
  STEPS,
  tidyName,
  writeDraft,
  type Draft,
  type Step,
} from '@/lib/welcome'
import type FigureStepType from './FigureStep'
import { WelcomeFigure } from './WelcomeFigure'

/*
 * The first questions (ADR 0064, 0078): one at a time in a panel under the figure they dress. The address holds the
 * step, so Back goes back one question; answers wait in this tab and are saved at the end or on
 * "Later". Where they play is said to this device only.
 */

type Option<Id> = { id: Id; label: string }

export type WelcomeProps = {
  /** What the landing carried here, as its query: ties the kept answers to this visit. */
  from: string
  first: Step
  /** Answered on the landing. */
  given: Step[]
  /** Where "Later" leads. */
  later: string
  answers: Omit<Draft, 'placed'>
  /** Chosen on the landing. */
  area: AreaView | null
  city: CityId | null
  sports: Option<string>[]
  levels: Option<LevelId>[]
  areas: AreaView[]
  cities: Option<CityId>[]
  drawings: (CityBox & { id: CityId; drawing: ReactNode })[]
}

/** With the name question, and only then. */
const FigureStep = lazy<ComponentType<ComponentProps<typeof FigureStepType>>>(() =>
  import('./FigureStep').catch(() => ({ default: () => null })),
)
const ChosenFigure = lazy<ComponentType<{ figure: number }>>(() =>
  import('./FigureStep').then(
    (m) => ({ default: m.ChosenFigure }),
    () => ({ default: () => null }),
  ),
)

/** Names on the map keep clear of Back and Later over it. */
const UNDER_BAR = 66

const percent = (v: number, of: number) => `${((v / of) * 100).toFixed(2)}%`

export function Welcome(props: WelcomeProps) {
  const { from, given, areas, sports, levels } = props
  const t = useTranslations('Welcome')
  const locale = useLocale()
  const router = useRouter()
  const asked = useSearchParams().get('step')
  const step = isStep(asked) ? asked : props.first
  const origin = useOrigin()
  const [draft, setDraft] = useState<Draft>({ ...props.answers, placed: false })
  const [note, setNote] = useState<'asking' | 'denied' | 'unavailable' | null>(null)
  const [error, setError] = useState<'short' | 'failed' | null>(null)
  const [saving, start] = useTransition()
  const heading = useRef<HTMLHeadingElement>(null)
  const kept = useRef(false)
  const sent = useRef(false)

  const change = (next: Partial<Draft>) => {
    setError(null)
    setDraft((d) => ({ ...d, ...next }))
  }

  // ---- what is kept -------------------------------------------------------------------------

  useEffect(() => {
    const before = readDraft(from)
    if (before) setDraft(before)
    else {
      // The area said on the landing, once: later changes on this page count more.
      const { area } = props
      if (area) pickArea({ ...area, name: area.label })
    }
    kept.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, with what the server sent
  }, [])
  useEffect(() => {
    if (kept.current) writeDraft(from, draft)
  }, [from, draft])

  // Known before the question came up (near me on the landing): not asked again.
  const seenWhere = useRef(step === 'where')
  useEffect(() => {
    if (step === 'where') seenWhere.current = true
    else if (origin && !seenWhere.current) setDraft((d) => (d.placed ? d : { ...d, placed: true }))
  }, [step, origin])

  // ---- from one question to the next ----------------------------------------------------------

  const known: Step[] = draft.placed && !given.includes('where') ? [...given, 'where'] : given
  const steps = STEPS.filter((s) => s === step || !known.includes(s))
  const go = (to: Step) => {
    const q = new URLSearchParams(window.location.search)
    q.set('step', to)
    history.pushState(null, '', `?${q}`)
  }
  // The new question is read out, and the keyboard starts from it.
  const shown = useRef(step)
  useEffect(() => {
    if (shown.current === step) return
    shown.current = step
    setNote(null)
    setError(null)
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [step])

  const finish = () => {
    const name = tidyName(draft.name)
    if (name && [...name].length < NAME_MIN) {
      setError('short')
      document.getElementById('shirt-name')?.focus()
      return
    }
    if (sent.current) return
    sent.current = true
    start(async () => {
      const r = await saveWelcome({
        sports: draft.sports,
        level: draft.level,
        name,
        figure: draft.figure,
      }).catch(() => ({
        ok: false,
      }))
      if (!r.ok) {
        sent.current = false
        setError('failed')
        return
      }
      setAsked()
      kept.current = false
      writeDraft(from, null)
      start(() => router.replace('/welcome/games'))
    })
  }
  const onward = () => {
    const next = nextStep(step, known)
    if (next) go(next)
    else finish()
  }

  // ---- where ----------------------------------------------------------------------------------

  const area = areas.find((a) => a.id === origin?.id) ?? null
  const me = origin && !area ? origin.at : null
  const inside = props.drawings.find(
    ({ box }) => me && me.lat <= box.n && me.lat >= box.s && me.lng >= box.w && me.lng <= box.e,
  )
  const cityId = area?.city ?? (me ? (inside?.id ?? null) : (props.city ?? props.drawings[0]!.id))
  const drawn = step === 'where' ? props.drawings.find((d) => d.id === cityId) : undefined
  const map = useMemo(() => {
    if (!drawn) return null
    const here = areas.filter((a) => a.city === drawn.id)
    const at = area ?? me
    const frame = frameOf(drawn, at ? [at] : [], !at)
    // Their own position stands on the map like an area without a name.
    const spots = me ? [...here, { ...me, id: 'me', city: drawn.id, label: '' }] : here
    const layout = layoutMap({
      city: drawn,
      frame,
      games: [],
      best: null,
      areas: spots,
      chosen: area?.id ?? (me ? 'me' : null),
      me: null,
    })
    return { here, frame, layout }
  }, [drawn, areas, area, me])

  const pick = (a: AreaView) => {
    setNote(null)
    pickArea({ ...a, name: a.label })
  }
  const onMap = (e: MouseEvent<HTMLElement>) => {
    if (!drawn || !map) return
    const box = e.currentTarget.getBoundingClientRect()
    const near = areaAt(drawn, map.frame, map.here, {
      x: (e.clientX - box.left) / box.width,
      y: (e.clientY - box.top) / box.height,
    })
    if (near) pick(near)
  }
  const nearMe = () => {
    setNote('asking')
    void askPosition().then((at) => setNote(typeof at === 'string' ? at : null))
  }

  // ---- what is on the page ----------------------------------------------------------------------

  const sport = draft.sports[0] ?? null
  const label = {
    sports: draft.sports
      .map((id) => sports.find((s) => s.id === id)?.label)
      .filter(Boolean)
      .join(', '),
    where: origin ? (area?.label ?? origin.area ?? t('where.hereShort')) : '',
    play: levels.find((l) => l.id === draft.level)?.label ?? '',
    name: tidyName(draft.name),
  } satisfies Record<Step, string>
  const others = STEPS.filter((s) => s !== step && s !== 'name' && label[s])
  const answered = label[step] !== ''
  const last = step === 'name'

  return (
    <main className="welcome" style={sportStyle(sport)} data-step={step}>
      <div className="welcome-stage" data-stage>
        {map && drawn ? (
          <div className="welcome-map" onClick={onMap}>
            <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} aria-hidden>
              <g
                style={{
                  transform: `scale(${(MAP_W / map.frame.w).toFixed(4)}) translate(${-map.frame.x.toFixed(1)}px, ${-map.frame.y.toFixed(1)}px)`,
                }}
              >
                {drawn.drawing}
              </g>
            </svg>
            <span aria-hidden>
              {map.layout.names
                .filter((n) => n.id !== 'me' && n.id !== area?.id && n.y > UNDER_BAR)
                .map((n) => (
                  <span
                    key={n.id}
                    className="welcome-place"
                    style={{ left: percent(n.x, MAP_W), top: percent(n.y, MAP_H) }}
                  >
                    {map.here.find((a) => a.id === n.id)?.label}
                  </span>
                ))}
            </span>
            <span
              className="welcome-spot"
              data-placed={origin ? '' : undefined}
              style={{
                left: percent(map.layout.kit.x, MAP_W),
                top: percent(map.layout.kit.y, MAP_H),
              }}
            >
              <WelcomeFigure step={step} sport={sport} placed={origin !== null} name="" />
              {area && <b aria-hidden>{area.label}</b>}
            </span>
          </div>
        ) : step === 'play' ? (
          // The ball says how hard, nobody stands for it (ADR 0066).
          <span className="welcome-force">
            <LevelPicture sport={sport ?? 'football'} band={draft.level ?? 1} />
          </span>
        ) : (
          <>
            <Court sport={sport} />
            <WelcomeFigure
              step={step}
              sport={sport}
              placed={origin !== null}
              name={label.name}
              own={
                draft.figure !== null && (
                  <Suspense>
                    <ChosenFigure figure={draft.figure} />
                  </Suspense>
                )
              }
            />
          </>
        )}
      </div>

      <div className="welcome-top">
        {step === steps[0] ? (
          <span />
        ) : (
          <button type="button" className="welcome-link" onClick={() => history.back()}>
            <Icon name="back" />
            {t('back')}
          </button>
        )}
        <form action={putOffWelcome} onSubmit={() => setAsked()}>
          <input type="hidden" name="sports" value={draft.sports.join(',')} />
          <input type="hidden" name="level" value={draft.level ?? ''} />
          <input type="hidden" name="to" value={props.later} />
          <button type="submit" className="welcome-link">
            {t('later')}
          </button>
        </form>
      </div>

      <form
        className="panel welcome-ask"
        onSubmit={(e) => {
          e.preventDefault()
          onward()
        }}
      >
        <h1 ref={heading} tabIndex={-1} id="question">
          <span className="sr-only">
            {t('step', { n: steps.indexOf(step) + 1, total: steps.length })}:{' '}
          </span>
          {t(`${step}.title`)}
        </h1>
        <p id="question-hint" className="welcome-hint">
          {t(`${step}.hint`)}
        </p>

        {step === 'sports' && (
          <div role="group" aria-labelledby="question" className="welcome-sports">
            {sports.map((s) => {
              const on = draft.sports.includes(s.id)
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={on}
                  className={on ? 'folded' : undefined}
                  onClick={() =>
                    change({
                      sports: on
                        ? draft.sports.filter((id) => id !== s.id)
                        : [s.id, ...draft.sports],
                    })
                  }
                >
                  <SportBall sport={s.id} size={52} />
                  {s.label}
                </button>
              )
            })}
          </div>
        )}

        {step === 'where' && (
          <div className="welcome-where">
            <button
              type="button"
              className="btn btn-secondary"
              aria-disabled={note === 'asking' || undefined}
              onClick={() => note !== 'asking' && nearMe()}
            >
              <Icon name="nearMe" className="size-[1.125rem]" />
              {t('where.near')}
            </button>
            <label>
              <span className="sr-only">{t('where.area')}</span>
              <select
                className="field"
                value={area?.id ?? ''}
                onChange={(e) => {
                  const a = areas.find((x) => x.id === e.target.value)
                  if (a) pick(a)
                }}
              >
                <option value="" disabled>
                  {t('where.none')}
                </option>
                {props.cities.map((c) => (
                  <optgroup key={c.id} label={c.label}>
                    {areas
                      .filter((a) => a.city === c.id)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <p role="status">
              {note ? t(`where.${note}`) : me ? (origin?.area ?? t('where.here')) : null}
            </p>
          </div>
        )}

        {step === 'play' && (
          <RubberTrack role="group" aria-labelledby="question" className="welcome-levels">
            {levels.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={draft.level === l.id}
                className={RUBBER_SLOT}
                onClick={() => change({ level: draft.level === l.id ? null : l.id })}
              >
                <span className="welcome-level">
                  {/* The strongest answer stands for the two strongest levels (ADR 0079). */}
                  {(l.id === 4 ? ([4, 5] as const) : [l.id]).map((band) => (
                    <LevelPicture key={band} sport={sport ?? 'football'} band={band} />
                  ))}
                </span>
                {l.label}
              </button>
            ))}
          </RubberTrack>
        )}

        {last && (
          <div className="welcome-name">
            <label htmlFor="shirt-name" className="sr-only">
              {t('name.label')}
            </label>
            <input
              id="shirt-name"
              className="field"
              value={draft.name}
              maxLength={NAME_MAX}
              autoComplete="name"
              lang={locale}
              aria-invalid={error === 'short' || undefined}
              aria-describedby={error === 'short' ? 'question-error' : 'question-hint'}
              onChange={(e) => change({ name: e.target.value })}
            />
            <Suspense>
              <FigureStep
                value={draft.figure}
                onChange={(figure) => change({ figure })}
                legend={t('name.figure')}
              />
            </Suspense>
          </div>
        )}

        {error && (
          <p role="alert" id="question-error" className="welcome-error">
            {t(error === 'short' ? 'name.short' : 'failed')}
          </p>
        )}

        <button
          type="submit"
          className={answered || last ? 'btn btn-primary' : 'btn btn-quiet'}
          aria-disabled={saving || undefined}
        >
          {t(last ? (saving ? 'name.finishing' : 'name.finish') : answered ? 'next' : 'skip')}
        </button>

        {others.length > 0 && (
          <p className="welcome-chosen">
            {t('chosen')}:{' '}
            {others.map((s, i) => (
              <span key={s}>
                {i > 0 && ', '}
                <button type="button" onClick={() => go(s)}>
                  <span className="sr-only">{t('change', { what: '' })}</span>
                  {label[s]}
                </button>
              </span>
            ))}
          </p>
        )}
        {step === 'sports' && (
          <Link href="/onboarding" className="welcome-link welcome-team">
            {t('team')}
          </Link>
        )}
        {drawn && <small className="welcome-credit">{t('where.credit')}</small>}
      </form>
    </main>
  )
}
