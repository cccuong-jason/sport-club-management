import { Icon } from '@/components/icons/Icon'
import { sportArt } from '@/lib/sport-art'
import { clsx } from 'clsx'

/** A sport's small ball cutout; a sport without its own render shows a plain ball icon. Decoration. */
export function MapBall({ sport, className }: { sport: string; className?: string }) {
  const { ball } = sportArt(sport)
  return ball ? (
    // eslint-disable-next-line @next/next/no-img-element -- sized, versioned and immutable already
    <img
      src={ball.small}
      alt=""
      width={ball.width}
      height={ball.height}
      draggable={false}
      className={clsx('map-ball', className)}
    />
  ) : (
    <Icon name="ball" className={clsx('map-ball', className)} />
  )
}
