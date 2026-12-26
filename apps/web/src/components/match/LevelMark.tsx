import type { LevelKind } from './card-text'

/*
 * A game's level in one glance (ADR 0059): a filled shape and one or two words. The shapes differ
 * without their colour: a tick in a disc fits the viewer, two sharp peaks are stronger, a low
 * hill is easier, two heads are anyone. With no viewer level the same disc says "from, to" (an up and
 * a down mark) beside the band's own numbers, and compares with nobody. The full sentence is for screen readers here, and in words on the game's page.
 * No server or client code: words come in as props.
 */

const SHAPE: Record<LevelKind, string> = {
  fits: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-1.6 14.6-4.3-4.2 2-2 2.3 2.2 5.5-5.7 2.1 2-7.6 7.7Z',
  stronger: 'M1 21 9.2 4.5c.4-.8 1.5-.8 1.9 0l3.1 6.2 1.3-2.2c.4-.7 1.4-.7 1.8 0L23 21H1Z',
  easier: 'M0 20c4.8 0 6-9 12-9s7.2 9 12 9H0Z',
  range:
    'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 3.2 4.6 5.4H7.4L12 5.2Zm0 13.6-4.6-5.4h9.2L12 18.8Z',
  any: 'M8.2 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM1 20.5c0-4 3-7 7.2-7s7.2 3 7.2 7H1Zm15.8-9.5a3.3 3.3 0 1 0-1.7-6.1 5.8 5.8 0 0 1-.8 5.2c.7.6 1.6.9 2.5.9Zm.9 9.5H23c0-3.8-2.4-6.7-6-6.9 1.3 1.9 2 4.2.7 6.9Z',
}

export function LevelMark({
  kind,
  label,
  say,
}: {
  kind: LevelKind
  /** "Stronger", "2–4". */
  label: string
  /** The whole sentence, for screen readers; left out where the label is that sentence. */
  say?: string
}) {
  return (
    <span className="level-mark" data-level={kind}>
      <svg viewBox="0 0 24 24" aria-hidden>
        <path d={SHAPE[kind]} />
      </svg>
      <span aria-hidden={say ? true : undefined}>{label}</span>
      {say && <span className="sr-only">{say}</span>}
    </span>
  )
}
