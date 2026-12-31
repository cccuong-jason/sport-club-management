'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { Panel } from '@/components/layout/parts'
import { Choice } from '@/components/play/Choice'
import { DayField } from '@/components/play/DayField'
import { Field } from '@/components/play/Field'
import { LevelPick } from '@/components/play/LevelPick'
import { LEVEL_BANDS, LevelPicture, type LevelBand } from '@/components/play/LevelPicture'
import { MonthSheet, type DayMark } from '@/components/play/MonthSheet'
import { Status } from '@/components/play/Status'
import { Steps } from '@/components/play/Steps'
import { TimeDial } from '@/components/play/TimeDial'
import { SportBall } from '@/components/sport-art/SportArt'
import { FINDER_SPORTS, type FinderSport } from '@/lib/finder'
import { shiftMonth } from '@/lib/month'
import { lengthsOf } from '@/lib/play-time'
import { shiftDay } from '@/lib/week'

const VISITORS = ['any', 'men', 'women'] as const

/** The parts of round three that answer to a hand, all for one sport (ADR 0079). `id` keeps two themes apart. */
export function PlayParts({ id, today }: { id: string; today: string }) {
  const t = useTranslations('Gallery.parts')
  const tMatch = useTranslations('Match')
  const tForm = useTranslations('GameForm')
  const tSports = useTranslations('Sports')
  const locale = useLocale()
  const [sport, setSport] = useState<FinderSport>('football')
  const [step, setStep] = useState(2)
  const [who, setWho] = useState<(typeof VISITORS)[number]>('any')
  const [levels, setLevels] = useState<{ min: LevelBand; max: LevelBand }>({ min: 2, max: 4 })
  const [day, setDay] = useState(today)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [time, setTime] = useState({ start: 18 * 60, length: lengthsOf('football').usual })
  const marks = new Map<string, DayMark>(
    [
      [0, ['football', 'badminton']],
      [2, ['tennis']],
      [5, ['football']],
      [9, ['pickleball', 'badminton', 'football']],
    ].map(([after, sports]) => [
      shiftDay(today, after as number),
      {
        sports: sports as string[],
        label: (sports as FinderSport[]).map((s) => tSports(s)).join(', '),
      },
    ]),
  )
  const max = shiftDay(today, 60)

  return (
    <div className="grid gap-4 lg:grid-cols-3" data-gallery="play">
      <Panel title={t('steps')} text={tMatch('steps.of', { step: step + 1, total: 5 })}>
        <div className="mt-3">
          <Steps
            names={FINDER_SPORTS.slice(0, 5).map((s) => tSports(s))}
            current={step}
            sport={sport}
            onGo={setStep}
          />
          <button
            type="button"
            className="btn btn-secondary mt-3 w-full"
            onClick={() => setStep((s) => Math.min(4, s + 1))}
          >
            {tMatch('steps.of', { step: Math.min(5, step + 2), total: 5 })}
          </button>
        </div>
      </Panel>
      <Panel title={t('choice')}>
        <div className="mt-3 grid gap-3">
          <Choice
            name={`${id}-who`}
            label={tForm('genderMix')}
            options={VISITORS.map((v) => ({ id: v, label: tForm(`gender.${v}`) }))}
            value={who}
            onPick={setWho}
          />
          <Choice
            name={`${id}-sport`}
            label={tForm('sport')}
            options={FINDER_SPORTS.map((s) => ({
              id: s,
              label: tSports(s),
              picture: <SportBall sport={s} size={44} />,
            }))}
            value={sport}
            onPick={(s) => {
              setSport(s)
              setTime((v) => ({ ...v, length: lengthsOf(s).usual }))
            }}
          />
        </div>
      </Panel>
      <Panel title={t('level')}>
        <ul className="mt-3 grid gap-4">
          {LEVEL_BANDS.map((band) => (
            <li key={band} className="flex items-center gap-4">
              <LevelPicture sport={sport} band={band} />
              <span>
                <strong className="block">{tMatch(`levels.${band}`)}</strong>
                {tMatch(`levelHints.${band}`)}
              </span>
            </li>
          ))}
        </ul>
        <LevelPick sport={sport} value={levels} onChange={setLevels} />
      </Panel>
      <Panel title={t('dial')}>
        <div className="mt-3">
          <TimeDial name={`${id}-half`} sport={sport} value={time} onChange={setTime} />
        </div>
      </Panel>
      <div className="grid content-start gap-4">
        <MonthSheet
          month={month}
          today={today}
          chosen={day}
          marks={marks}
          locale={locale}
          min={today}
          max={max}
          prev={
            month > today.slice(0, 7)
              ? { onClick: () => setMonth(shiftMonth(month, -1)) }
              : undefined
          }
          next={
            month < max.slice(0, 7) ? { onClick: () => setMonth(shiftMonth(month, 1)) } : undefined
          }
          onPick={setDay}
        />
        <Panel title={t('field')}>
          <div className="mt-3 grid gap-3">
            <DayField
              value={day}
              min={today}
              max={max}
              onChange={(d) => {
                setDay(d)
                setMonth(d.slice(0, 7))
              }}
            />
            <Field
              label={tForm('price')}
              inputMode="numeric"
              defaultValue="60000"
              hint={tForm('capacityHint')}
            />
            <Field
              label={tForm('venueName')}
              defaultValue="1"
              error={tForm('formatHint.fill_in')}
            />
          </div>
        </Panel>
      </div>
      <Panel title={t('status')}>
        <div className="mt-3 grid gap-3">
          <Status tone="ok">{tMatch('status.joined')}</Status>
          <Status tone="wait">{tMatch('status.requested')}</Status>
          <Status tone="todo" icon="wallet">
            {tMatch('status.offered')}
          </Status>
          <Status tone="off">{tMatch('status.cancelled')}</Status>
        </div>
      </Panel>
    </div>
  )
}
