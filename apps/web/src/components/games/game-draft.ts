/*
 * What the create form says so far, read from the form itself, for its live preview. Pure: the
 * server action stays the only place that turns a form into a game.
 */

export type GameDraft = {
  sport: string
  format: string
  /** "YYYY-MM-DD" and "HH:MM", as the fields give them; '' while empty. */
  date: string
  time: string
  /** The end time, before the start when it runs past midnight. */
  endTime: string
  venue: string
  note: string
  levelMin: number
  levelMax: number
  capacity: number
  /** Places gone before anybody joins: the organiser's own, when they play. */
  taken: number
  /** Places others can take. */
  placesLeft: number
  /** Positions asked for, when the places are counted by position. */
  positions: string[]
  joinMode: 'instant' | 'request'
  price: number
}

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const whole = (form: FormData, key: string) => Math.max(0, Math.trunc(Number(form.get(key)) || 0))

export function readDraft(form: FormData, positions: readonly string[]): GameDraft {
  const format = text(form, 'format')
  const byPosition = format === 'fill_in' && form.get('byPosition') === 'on'
  const capacity = byPosition
    ? positions.reduce((n, p) => n + whole(form, `pos_${p}`), 0)
    : whole(form, 'capacity')
  const taken = form.get('organiserPlays') === 'on' ? Math.min(1, capacity) : 0
  return {
    sport: text(form, 'sport'),
    format,
    date: text(form, 'date'),
    time: text(form, 'startTime'),
    endTime: text(form, 'endTime'),
    venue: text(form, 'venueName'),
    note: text(form, 'note'),
    levelMin: whole(form, 'levelMin') || 1,
    levelMax: whole(form, 'levelMax') || 5,
    capacity,
    taken,
    placesLeft: capacity - taken,
    positions: byPosition ? positions.filter((p) => whole(form, `pos_${p}`) > 0) : [],
    joinMode: text(form, 'joinMode') === 'request' ? 'request' : 'instant',
    price: whole(form, 'pricePerPerson'),
  }
}
