import { getTranslations } from 'next-intl/server'
import { Player } from './Player'

/** A page that may take over a second: nothing at first, then the player runs. */
export async function Waiting() {
  const t = await getTranslations('States')
  return (
    <div
      className="waiting flex min-h-[70vh] flex-col items-center justify-center gap-4"
      data-waiting
    >
      <Player sport={null} move="run" worn className="player-large" />
      <p role="status" className="font-semibold">
        {t('loading')}
      </p>
    </div>
  )
}
