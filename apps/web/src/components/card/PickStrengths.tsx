'use client'

import type { StrengthsToPick } from '@scm/contract'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { pickStrengths } from '@/app/[locale]/(main)/games/strengths/actions'
import { useActionMessage } from '@/hooks/use-action'
import { Link } from '@/i18n/routing'
import { skillArt } from './art'

type Skill = StrengthsToPick['skills'][number]

/** Two at most: a third takes the place of the first. */
export const toggle = (on: readonly Skill[], skill: Skill): Skill[] =>
  on.includes(skill) ? on.filter((s) => s !== skill) : [...on, skill].slice(-2)

/**
 * One person at a time, two strengths at most, and always a way past (ADR 0076). Every choice is
 * saved as it is made, so leaving half-way loses nothing.
 */
export function PickStrengths({
  view,
  clubId,
  until,
  sent,
  skipped,
}: {
  view: StrengthsToPick
  clubId: string | null
  /** The last moment: "09:24" and "02/01". */
  until: { time: string; date: string }
  /** Drawings for the end: something was chosen, or everybody skipped. */
  sent?: ReactNode
  skipped?: ReactNode
}) {
  const t = useTranslations('Card')
  const ts = useTranslations('Card.strengths')
  const message = useActionMessage()
  const [people, setPeople] = useState(view.people)
  const [left, setLeft] = useState(view.peopleLeft)
  const [at, setAt] = useState(0)
  const [on, setOn] = useState<Skill[]>(view.people[0]?.skills ?? [])
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const title = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  useEffect(() => {
    if (moved.current) title.current?.focus()
  }, [at])

  /** With everybody chosen for whom one may, only those already chosen are left to change. */
  const open = (i: number, rest: number) => rest > 0 || (people[i]?.skills.length ?? 0) > 0
  const go = (list: typeof people, rest: number) => {
    let i = at + 1
    while (i < list.length && !(rest > 0 || list[i]!.skills.length > 0)) i++
    moved.current = true
    setProblem(null)
    setAt(i)
    setOn(list[i]?.skills ?? [])
  }
  const person = people[at]

  if (!person) {
    const count = people.filter((p) => p.skills.length > 0).length
    return (
      <div className="strengths-done">
        {count ? sent : skipped}
        <h1 ref={title} tabIndex={-1} className="page-title">
          {ts(count ? 'sent' : 'skipped')}
        </h1>
        <p>{count ? ts('sentNote', { count }) : ts('skippedNote', until)}</p>
        <div className="card-buttons">
          <Link href="/home" className="btn btn-primary">
            {ts('done')}
          </Link>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setAt(0)
              setOn(people[0]?.skills ?? [])
            }}
          >
            {ts('again')}
          </button>
        </div>
      </div>
    )
  }

  const last = !people.some((_, i) => i > at && open(i, left - (person.skills.length ? 0 : 1)))
  const say = { number: at + 1, count: people.length }
  const next = () =>
    start(async () => {
      const r = await pickStrengths(view.source, view.id, clubId, person.id, on)
      if (!r.success) return setProblem(message(r))
      const list = people.map((p, i) => (i === at ? { ...p, skills: on } : p))
      const rest = left - (person.skills.length ? 0 : 1)
      setPeople(list)
      setLeft(rest)
      go(list, rest)
    })

  return (
    <div className="strengths">
      <p className="text-muted-foreground">
        {ts(
          person.relation === 'teammate'
            ? 'mate'
            : person.relation === 'opponent'
              ? 'rival'
              : 'person',
          say,
        )}
      </p>
      <h1 ref={title} tabIndex={-1} className="page-title">
        {person.displayName}
      </h1>
      <fieldset>
        <legend className="section-title">{ts('title')}</legend>
        <p>
          {ts('max')} {ts('secret')}
        </p>
        <div className="strengths-skills">
          {view.skills.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={on.includes(s)}
              onClick={() => setOn(toggle(on, s))}
            >
              <svg aria-hidden viewBox="0 0 216 216">
                <use href={skillArt(view.sport, s)} width="216" height="216" />
              </svg>
              {t(`skill.${s}`, { sport: view.sport })}
            </button>
          ))}
        </div>
      </fieldset>
      {problem && <p role="alert">{problem}</p>}
      <div className="card-buttons">
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || on.length === 0}
          onClick={next}
        >
          {ts(last ? 'send' : 'next')}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={pending}
          onClick={() => go(people, left)}
        >
          {ts('skip')}
        </button>
      </div>
    </div>
  )
}
