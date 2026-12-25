import type { Choices, LevelId } from './finder'

/*
 * The first questions (ADR 0064) as pure steps: which there are, which one is next, and what a reload
 * brings back. The address holds the step; answers wait in this tab until they are saved.
 */

export const STEPS = ['sports', 'where', 'play', 'name'] as const
export type Step = (typeof STEPS)[number]

export const isStep = (v: unknown): v is Step => (STEPS as readonly unknown[]).includes(v)

/** What the landing already asked: these questions are skipped, and can still be changed. */
export function givenBy(c: Choices): Step[] {
  const given: Step[] = []
  if (c.sport) given.push('sports')
  if (c.area) given.push('where')
  if (c.level) given.push('play')
  return given
}

/** The first question nobody answered; the name is always asked. */
export const firstStep = (given: readonly Step[]): Step =>
  STEPS.find((s) => !given.includes(s)) ?? 'name'

/** The next question to ask, or null after the last. */
export const nextStep = (step: Step, given: readonly Step[]): Step | null =>
  STEPS.slice(STEPS.indexOf(step) + 1).find((s) => !given.includes(s)) ?? null

export type Draft = {
  /** The one picked last is first: it is what the figure wears. */
  sports: string[]
  level: LevelId | null
  name: string
  /** The drawn figure they picked; null is the neutral one. */
  figure: number | null
  /** This device knew where they play before the question came up: it is not asked. */
  placed: boolean
}

const KEY = 'scm-welcome'

/** The answers of this tab; `from` ties them to one visit, so a new one starts afresh. */
export function readDraft(from: string): Draft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as
      (Partial<Draft> & { from?: string }) | null
    if (!d || d.from !== from || !Array.isArray(d.sports) || typeof d.name !== 'string') return null
    const level = [1, 2, 3, 4].includes(d.level as number) ? (d.level as LevelId) : null
    return {
      sports: d.sports.filter((s) => typeof s === 'string'),
      level,
      name: d.name,
      figure: typeof d.figure === 'number' ? d.figure : null,
      placed: d.placed === true,
    }
  } catch {
    return null
  }
}

/** Storage may be blocked: a reload then starts again. */
export function writeDraft(from: string, draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(KEY, JSON.stringify({ ...draft, from }))
    else sessionStorage.removeItem(KEY)
  } catch {
    // See above.
  }
}

export const NAME_MIN = 2
export const NAME_MAX = 40
/** One space between words, no more than the shirt's field takes. */
export const tidyName = (raw: string) =>
  [...raw.normalize('NFC').trim().replace(/\s+/g, ' ')].slice(0, NAME_MAX).join('')
