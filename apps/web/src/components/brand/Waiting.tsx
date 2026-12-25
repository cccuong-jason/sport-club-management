import { getTranslations } from 'next-intl/server'
import { Art } from '@/components/art/Art'

/** A page that may take over a second: nothing at first, then a ball rolls (player.css: it moves
    before any script is there). */
export async function Waiting() {
  const t = await getTranslations('States')
  return (
    <div
      className="waiting flex min-h-[70vh] flex-col items-center justify-center gap-4"
      data-waiting
    >
      <Art scene="loading" still className="rolling" />
      <p role="status" className="font-semibold">
        {t('loading')}
      </p>
    </div>
  )
}
