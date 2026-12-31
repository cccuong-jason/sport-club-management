import { CARD_VIEW } from '@scm/card'
import { cn } from '@/lib/utils'
import { backOf, frontOf, type CardView } from './art'

/**
 * A player card (ADR 0076), drawn by the server. The picture is decoration for a screen reader:
 * `say` holds both sides in words and is read once. The other side turns up with a checkbox, so it
 * needs no client code and works with a keyboard; styles/card.css turns the card.
 */
export function PlayerCard({
  card,
  say,
  flip,
  className,
}: {
  card: CardView
  say: string
  /** Names the switch that shows the back; without it there is only the front. */
  flip?: string
  className?: string
}) {
  return (
    <div className={cn('pcard', className)}>
      <p className="sr-only">{say}</p>
      {flip && (
        <label className="pcard-flip">
          <input type="checkbox" role="switch" />
          <span>{flip}</span>
        </label>
      )}
      <div className="pcard-turn" aria-hidden>
        <svg
          className="pcard-front"
          viewBox={CARD_VIEW}
          dangerouslySetInnerHTML={{ __html: frontOf(card) }}
        />
        {flip && (
          <svg
            className="pcard-back"
            viewBox={CARD_VIEW}
            dangerouslySetInnerHTML={{ __html: backOf(card) }}
          />
        )}
      </div>
    </div>
  )
}
