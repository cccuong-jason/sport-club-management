'use client'

import { useRef, useState, type FormEvent } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { createEvent } from '@/app/[locale]/(main)/events/actions'
import { Dock, Panel } from '@/components/layout/parts'
import { Choice } from '@/components/play/Choice'
import { DayField } from '@/components/play/DayField'
import { Field } from '@/components/play/Field'
import { MonthSheet, type DayMark } from '@/components/play/MonthSheet'
import { Status } from '@/components/play/Status'
import { TimeDial } from '@/components/play/TimeDial'
import { useAction } from '@/hooks/use-action'
import { useRouter } from '@/i18n/routing'
import { formatDate } from '@/lib/format'
import { shiftMonth } from '@/lib/month'
import { clock, endOf, lengthsOf, type PlayTime } from '@/lib/play-time'
import { dayStart } from '@/lib/week'

/** Something the team has on a day: "19:00 Friendly". */
export type BusyDay = { day: string; what: string }

const TYPES = ['training', 'match'] as const
type Wrong = Partial<Record<'title' | 'location' | 'matchFee', string>>

/** What, which day, what time and where: a panel each. The dock says the day and the hour, and creates it. */
export function NewEventForm({
  sport,
  today,
  busy,
  seasons,
}: {
  sport: string
  today: string
  busy: BusyDay[]
  seasons: { id: string; name: string }[]
}) {
  const t = useTranslations('Events')
  const tf = useTranslations('Events.form')
  const tl = useTranslations('Lead.team')
  const locale = useLocale()
  const router = useRouter()
  const { run, pending } = useAction()
  const form = useRef<HTMLFormElement>(null)
  const [type, setType] = useState<(typeof TYPES)[number]>('training')
  const [day, setDay] = useState(today)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [time, setTime] = useState<PlayTime>({ start: 18 * 60, length: lengthsOf(sport).usual })
  const [wrong, setWrong] = useState<Wrong>({})

  const byDay = new Map<string, string[]>()
  for (const b of busy) byDay.set(b.day, [...(byDay.get(b.day) ?? []), b.what])
  const marks = new Map(
    [...byDay].map(([key, what]): [string, DayMark] => [
      key,
      { sports: what.map(() => sport), label: what.join(', ') },
    ]),
  )
  const taken = byDay.get(day)

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (pending) return
    const data = new FormData(e.currentTarget)
    const said = (name: string) => String(data.get(name) ?? '').trim()
    const now: Wrong = {}
    if (said('title').length < 2) now.title = tf('needTitle')
    if (said('location').length < 2) now.location = tf('needPlace')
    if (!/^[\d.,\s]*$/.test(said('matchFee'))) now.matchFee = tf('feeError')
    setWrong(now)
    const first =
      Object.keys(now)[0] ??
      // A day or an hour that cannot be read is said at its own field.
      form.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]:not([name])')
    if (first) {
      const at = typeof first === 'string' ? form.current?.elements.namedItem(first) : first
      return (at as HTMLElement | null)?.focus()
    }
    data.set('type', type)
    data.set('date', day)
    data.set('startTime', clock(time.start))
    data.set('endTime', clock(endOf(time)))
    run(
      () => createEvent(data),
      () => router.push('/events'),
    )
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="with-dock">
      <div className="panels">
        <Panel page id="new-event" title={tf('title')} text={tl('createEvent')}>
          <div className="mt-4 grid gap-3">
            <Choice
              name="kind"
              label={tf('type')}
              options={TYPES.map((id) => ({ id, label: t(`type.${id}`) }))}
              value={type}
              onPick={setType}
            />
            <Field
              name="title"
              label={tf('eventTitle')}
              placeholder={tf('eventTitlePlaceholder')}
              maxLength={120}
              error={wrong.title}
            />
          </div>
        </Panel>
        <div className="panels panels-pair new-event-when">
          <div className="panels">
            <MonthSheet
              large
              month={month}
              today={today}
              chosen={day}
              marks={marks}
              locale={locale}
              prev={{ onClick: () => setMonth(shiftMonth(month, -1)) }}
              next={{ onClick: () => setMonth(shiftMonth(month, 1)) }}
              onPick={setDay}
            />
            <Panel>
              <DayField
                value={day}
                onChange={(d) => {
                  setDay(d)
                  setMonth(d.slice(0, 7))
                }}
              />
              <div aria-live="polite">
                {taken && (
                  <div className="mt-3">
                    <Status tone="wait" icon="day">
                      {tl('dayTaken', { what: taken.join(', ') })}
                    </Status>
                  </div>
                )}
              </div>
            </Panel>
          </div>
          <Panel id="new-event-time" title={tf('time')} text={tl('eventTime')}>
            <div className="mt-3">
              <TimeDial sport={sport} value={time} onChange={setTime} />
            </div>
          </Panel>
        </div>
        <Panel id="new-event-place" title={tf('where')} text={tl('eventWhere')}>
          <div className="mt-4 grid gap-3">
            <Field
              name="location"
              label={tf('location')}
              placeholder={tf('locationPlaceholder')}
              maxLength={200}
              error={wrong.location}
            />
            {type === 'match' && (
              <Field
                name="matchFee"
                label={tf('fee')}
                inputMode="numeric"
                autoComplete="off"
                placeholder={tf('feePlaceholder')}
                unit="VND"
                error={wrong.matchFee}
              />
            )}
            {seasons.length > 0 && (
              <Field as="select" name="seasonId" label={tf('season')} defaultValue="">
                <option value="">{tf('noSeason')}</option>
                {seasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Field>
            )}
          </div>
        </Panel>
      </div>
      <Dock
        label={tf('title')}
        fact={{
          label: formatDate(dayStart(day), locale, { weekday: true }),
          value: clock(time.start),
        }}
      >
        <button type="submit" aria-disabled={pending || undefined} className="btn btn-primary">
          {tf('submit')}
        </button>
      </Dock>
    </form>
  )
}
