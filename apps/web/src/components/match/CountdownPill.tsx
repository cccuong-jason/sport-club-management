import { getTranslations } from 'next-intl/server'
import { isSoon, type Countdown } from '@/lib/kickoff'
import { cn } from '@/lib/utils'

/** The countdown pill of agenda rows; lit in the action colour when the game is close. */
export async function CountdownPill({ countdown }: { countdown: Countdown }) {
  const t = await getTranslations('Games.countdown')
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-bold uppercase tracking-[0.06em]',
        isSoon(countdown) ? 'bg-action text-action-foreground' : 'bg-muted text-foreground',
      )}
    >
      {t(countdown.key, { count: countdown.count })}
    </span>
  )
}
