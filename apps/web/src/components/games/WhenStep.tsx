'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { Choice } from '@/components/play/Choice'
import { DayField } from '@/components/play/DayField'
import { MonthSheet, type DayMark } from '@/components/play/MonthSheet'
import { TimeDial } from '@/components/play/TimeDial'
import { formatWeekdayName } from '@/lib/format'
import { shiftMonth } from '@/lib/month'
import { dayStart, shiftDay, vnWeekday } from '@/lib/week'
import { FormPanel } from './FormPanel'
import { hourOf, type Busy, type GameDraft } from './game-draft'

/** The day and the hours: days that already hold something carry its ball. */
export function WhenStep({
  draft,
  busy,
  month,
  onMonth,
  today,
  lastDay,
  nameOf,
  onChange,
  children,
}: {
  draft: GameDraft
  busy: readonly Busy[]
  month: string
  onMonth: (month: string) => void
  today: string
  lastDay: string
  nameOf: (sport: string) => string
  onChange: (next: Partial<GameDraft>) => void
  /** What is wrong with the time, or what it runs into. */
  children: ReactNode
}) {
  const t = useTranslations('GameForm')
  const tMatch = useTranslations('Match')
  const locale = useLocale()
  const tomorrow = shiftDay(today, 1)
  // The next day off that is neither today nor tomorrow: Saturday, else Sunday.
  const off = [2, 3, 4, 5, 6, 7]
    .map((n) => shiftDay(today, n))
    .find((d) => vnWeekday(dayStart(d)) >= 6)!
  const soon = [
    { id: today, label: tMatch('day.today') },
    { id: tomorrow, label: tMatch('day.tomorrow') },
    { id: off, label: formatWeekdayName(dayStart(off), locale) },
  ]
  const pick = (day: string) => {
    onChange({ day })
    onMonth(day.slice(0, 7))
  }
  const marks = new Map<string, DayMark>()
  for (const { day } of busy) {
    if (marks.has(day)) continue
    const list = busy.filter((b) => b.day === day)
    marks.set(day, {
      sports: list.map((b) => b.sport),
      label: t('busy', {
        count: list.length,
        what: list.map((b) => `${nameOf(b.sport)} ${hourOf(b.from)}`).join(', '),
      }),
    })
  }
  return (
    <>
      <Choice
        name="soon"
        label={t('soon')}
        on="ground"
        value={soon.some((s) => s.id === draft.day) ? draft.day : null}
        onPick={pick}
        options={soon}
      />
      <div className="form-when">
        <div className="form-day">
          <MonthSheet
            month={month}
            today={today}
            chosen={draft.day}
            marks={marks}
            locale={locale}
            min={today}
            max={lastDay}
            prev={
              month > today.slice(0, 7)
                ? { onClick: () => onMonth(shiftMonth(month, -1)) }
                : undefined
            }
            next={
              month < lastDay.slice(0, 7)
                ? { onClick: () => onMonth(shiftMonth(month, 1)) }
                : undefined
            }
            onPick={pick}
          />
          <div className="panel">
            <DayField value={draft.day} onChange={pick} min={today} max={lastDay} />
          </div>
        </div>
        <FormPanel id="time" title={t('time')} say={t('timeHint')}>
          <TimeDial
            sport={draft.sport}
            value={draft.time}
            onChange={(time) => onChange({ time })}
          />
          {children}
        </FormPanel>
      </div>
    </>
  )
}
