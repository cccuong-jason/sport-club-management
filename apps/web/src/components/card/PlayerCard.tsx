import { CARD_VIEW } from '@scm/card'
import { Icon } from '@/components/icons/Icon'
import { cn } from '@/lib/utils'
import { backOf, frontOf, type CardView } from './art'

/**
 * A player card (ADR 0076), drawn by the server. The picture is decoration for a screen reader:
 * `say` holds both sides in words and is read once. With `back` it has its other side, which
 * `CardFlip` turns up.
 */
export function PlayerCard({
  card,
  say,
  back = false,
  className,
}: {
  card: CardView
  say: string
  back?: boolean
  className?: string
}) {
  return (
    <div className={cn('pcard', className)}>
      <p className="sr-only">{say}</p>
      <div className="pcard-turn" aria-hidden>
        <svg
          className="pcard-front"
          viewBox={CARD_VIEW}
          dangerouslySetInnerHTML={{ __html: frontOf(card) }}
        />
        {back && (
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

/**
 * Turns the card inside the same `.card-side`: a checkbox that looks like a button, so it needs no client
 * code and works with a keyboard; styles/card.css turns the card.
 */
export function CardFlip({ label }: { label: string }) {
  return (
    <label className="btn btn-secondary pcard-flip">
      <input type="checkbox" role="switch" />
      <Icon name="swap" className="size-5" />
      {label}
    </label>
  )
}
