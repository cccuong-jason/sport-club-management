'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { SportBall } from '@/components/sport-art/SportArt'
import { sportArt } from '@/lib/sport-art'
import {
  angleOf,
  clock,
  DAY,
  endOf,
  fitLength,
  isAfternoon,
  lengthBetween,
  LONGEST,
  lengthsOf,
  parseClock,
  SHORTEST,
  STEP,
  turnEnd,
  turnStart,
  wrapDay,
  type PlayTime,
} from '@/lib/play-time'
import { Choice } from './Choice'
import { Field } from './Field'

/*
 * When a game is and how long (ADR 0079): a ring of twelve hours, the ball at its start and a light
 * handle at its end. The same can be done with a tap on the ring, the arrow keys, two typed times and
 * the track of lengths.
 */

const C = 150
const R = 112
const point = (minutes: number, r = R) => {
  const a = (angleOf(minutes) * Math.PI) / 180
  // Rounded: the server and the browser must write the same digits.
  return [C + r * Math.sin(a), C - r * Math.cos(a)].map((v) => Math.round(v * 100) / 100) as [
    number,
    number,
  ]
}
const TICKS = Array.from({ length: 48 }, (_, i) => {
  const [a, b] = [point(i * STEP, 132), point(i * STEP, i % 4 === 0 ? 141 : 138)]
  return { d: `M${a}L${b}`, hour: i % 4 === 0 }
})

type Hand = 'start' | 'end'
type Props = { sport: string; value: PlayTime; onChange: (v: PlayTime) => void }

export function TimeDial({
  name = 'half-day',
  sport,
  value,
  onChange,
}: Props & {
  /** Of its radio buttons, when a page has more than one dial. */
  name?: string
}) {
  const t = useTranslations('Calendar.dial')
  const ring = useRef<SVGSVGElement>(null)
  const held = useRef<Hand | null>(null)
  const { ball } = sportArt(sport)
  const end = endOf(value)
  const [sx, sy] = point(value.start)
  const [ex, ey] = point(end)
  const late = isAfternoon(value.start)

  const angleAt = (e: { clientX: number; clientY: number }) => {
    const box = ring.current!.getBoundingClientRect()
    const x = e.clientX - box.left - box.width / 2
    const y = e.clientY - box.top - box.height / 2
    return ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360
  }
  const set = (next: PlayTime) => {
    if (next.start !== value.start || next.length !== value.length) onChange(next)
  }
  const turn = (hand: Hand, angle: number) =>
    set(hand === 'start' ? turnStart(value, angle) : turnEnd(value, angle))
  const push = (hand: Hand, by: number) =>
    set(
      hand === 'start'
        ? { ...value, start: wrapDay(value.start + by) }
        : { ...value, length: fitLength(value.length + by) },
    )

  const keys = (hand: Hand) => (e: KeyboardEvent) => {
    const by = {
      ArrowRight: STEP,
      ArrowUp: STEP,
      ArrowLeft: -STEP,
      ArrowDown: -STEP,
      PageUp: 60,
      PageDown: -60,
    }[e.key]
    if (by !== undefined) push(hand, by)
    else if (e.key === 'Home')
      set(hand === 'start' ? { ...value, start: 0 } : { ...value, length: SHORTEST })
    else if (e.key === 'End')
      set(hand === 'start' ? { ...value, start: DAY - STEP } : { ...value, length: LONGEST })
    else return
    e.preventDefault()
  }
  const drag = (hand: Hand) => ({
    onPointerDown: (e: PointerEvent<SVGGElement>) => {
      if (e.button !== 0) return
      held.current = hand
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: PointerEvent<SVGGElement>) => {
      if (held.current === hand) turn(hand, angleAt(e))
    },
    onPointerUp: () => (held.current = null),
    onPointerCancel: () => (held.current = null),
    onKeyDown: keys(hand),
  })

  return (
    <div className="dial">
      <Choice
        name={name}
        label={t('half')}
        options={[
          { id: 'am', label: t('morning') },
          { id: 'pm', label: t('afternoon') },
        ]}
        value={late ? 'pm' : 'am'}
        onPick={() => set({ ...value, start: wrapDay(value.start + DAY / 2) })}
      />
      <svg ref={ring} viewBox="0 0 300 300" className="dial-ring">
        {/* A tap on the ring brings the ball there; the handles and the fields do the same for keys. */}
        <circle
          cx={C}
          cy={C}
          r={R}
          className="dial-track"
          onClick={(e) => turn('start', angleAt(e))}
        />
        {TICKS.map((tick) => (
          <path key={tick.d} d={tick.d} className="dial-tick" data-hour={tick.hour || undefined} />
        ))}
        <path
          className="dial-arc"
          d={`M${sx} ${sy}A${R} ${R} 0 ${value.length > DAY / 4 ? 1 : 0} 1 ${ex} ${ey}`}
        />
        <g aria-hidden>
          {Array.from({ length: 12 }, (_, i) => {
            const hour = i + (late ? 12 : 0)
            const [x, y] = point(i * 60, 78)
            return (
              <text
                key={i}
                x={x}
                y={y}
                className="dial-hour"
                data-now={Math.floor(value.start / 60) === hour || undefined}
              >
                {hour}
              </text>
            )
          })}
          <text x={C} y={C - 6} className="dial-time">
            {clock(value.start)}
          </text>
          <text x={C} y={C + 24} className="dial-until">
            {t('until', { time: clock(end) })}
          </text>
        </g>
        <g
          role="slider"
          tabIndex={0}
          aria-label={t('end')}
          aria-valuemin={SHORTEST}
          aria-valuemax={LONGEST}
          aria-valuenow={value.length}
          aria-valuetext={t('endValue', { time: clock(end), minutes: value.length })}
          className="dial-hand"
          {...drag('end')}
        >
          <circle cx={ex} cy={ey} r={25} className="dial-reach" />
          <circle cx={ex} cy={ey} r={14} className="dial-end" />
        </g>
        <g
          role="slider"
          tabIndex={0}
          aria-label={t('start')}
          aria-valuemin={0}
          aria-valuemax={DAY - 1}
          aria-valuenow={value.start}
          aria-valuetext={clock(value.start)}
          className="dial-hand"
          {...drag('start')}
        >
          <circle cx={sx} cy={sy} r={25} className="dial-reach" />
          {ball ? (
            <image href={ball.small} x={sx - 17} y={sy - 17} width={34} height={34} />
          ) : (
            <circle cx={sx} cy={sy} r={15} className="force-plain" />
          )}
        </g>
      </svg>
      <TypedTimes value={value} onChange={set} />
      <LengthTrack sport={sport} value={value} onChange={set} />
    </div>
  )
}

function TypedTimes({ value, onChange }: Omit<Props, 'sport'>) {
  const t = useTranslations('Calendar.dial')
  const [start, end] = [clock(value.start), clock(endOf(value))]
  const [text, setText] = useState({ start, end })
  const [error, setError] = useState<Partial<Record<Hand, string>>>({})
  useEffect(() => {
    setText({ start, end })
    setError({})
  }, [start, end])

  const settle = (hand: Hand) => {
    const at = parseClock(text[hand])
    if (at === null) return setError({ [hand]: t('typeError') })
    if (hand === 'start') onChange({ ...value, start: at })
    else {
      const length = lengthBetween(value.start, at)
      if (length === null) return setError({ end: t('lengthError', { hours: LONGEST / 60 }) })
      onChange({ ...value, length })
    }
    setError({})
    setText((x) => ({ ...x, [hand]: clock(at) }))
  }
  return (
    <div className="dial-typed">
      {(['start', 'end'] as const).map((hand) => (
        <Field
          key={hand}
          label={t(hand)}
          value={text[hand]}
          inputMode="numeric"
          autoComplete="off"
          error={error[hand]}
          onChange={(e) => setText({ ...text, [hand]: e.target.value })}
          onBlur={() => settle(hand)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            settle(hand)
          }}
        />
      ))}
    </div>
  )
}

/** How long, on a track with the lengths this sport is mostly played for. */
export function LengthTrack({ sport, value, onChange }: Props) {
  const t = useTranslations('Calendar.dial')
  const locale = useLocale()
  const { marks } = lengthsOf(sport)
  const max = Math.max(marks.at(-1)!, value.length)
  const share = (minutes: number) => (minutes - SHORTEST) / (max - SHORTEST)
  const at = (minutes: number) => ({ '--share': share(minutes) }) as React.CSSProperties
  return (
    <div className="length" style={at(value.length)}>
      <p className="length-head">
        <span>{t('length')}</span>
        <b>{t('minutes', { minutes: value.length })}</b>
      </p>
      <div className="length-track">
        <i aria-hidden className="length-fill" />
        {marks.map((m) => (
          <i key={m} aria-hidden className="length-dot" style={at(m)} />
        ))}
        <span aria-hidden className="length-ball">
          <SportBall sport={sport} size={36} />
        </span>
        <input
          type="range"
          min={SHORTEST}
          max={max}
          step={STEP}
          value={value.length}
          aria-label={t('length')}
          aria-valuetext={t('minutes', { minutes: value.length })}
          onChange={(e) => onChange({ ...value, length: Number(e.target.value) })}
        />
      </div>
      <div className="length-marks">
        {marks.map((m) => (
          <button
            key={m}
            type="button"
            style={at(m)}
            aria-pressed={m === value.length}
            aria-label={t('minutes', { minutes: m })}
            onClick={() => onChange({ ...value, length: m })}
          >
            {m.toLocaleString(locale)}
          </button>
        ))}
      </div>
    </div>
  )
}
