import type { ReactNode } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { ACTS, type ActId } from '@/components/art/acts'
import { Art } from '@/components/art/Art'
import { PEOPLE, type PersonId } from '@/components/art/people'
import { playAt, PLAYS } from '@/components/art/rally'
import { RallyStill } from '@/components/art/rally/Rally'
import { SCENES, type SceneId } from '@/components/art/scenes'
import { Icon } from '@/components/icons/Icon'
import { ICONS, type IconId } from '@/components/icons/icons'
import { EmptyState, STATES, type StateId } from '@/components/layout/EmptyState'

/*
 * Everything drawn (ADR 0065), for whoever places the next picture: the cast, what they do, the
 * scenes and the icons, in both themes. Only where COMPONENT_GALLERY=true, like the match cards.
 */

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { robots: { index: false, follow: false } }

const keys = <K extends string>(of: Record<K, unknown>) => Object.keys(of) as K[]

function Sheet({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="flex flex-wrap items-end gap-4">{children}</div>
    </section>
  )
}
/** A picture with its id under it, as the code calls it. */
function Named({ id, children }: { id: string; children: ReactNode }) {
  return (
    <figure className="text-center text-xs">
      {children}
      <figcaption>{id}</figcaption>
    </figure>
  )
}

export default async function ArtGallery() {
  if (process.env.COMPONENT_GALLERY !== 'true') notFound()
  const [t, tEmpty] = [await getTranslations('Gallery'), await getTranslations('States.empty')]
  return (
    <main>
      <h1 className="page-title p-6">{t('art.title')}</h1>
      {(['light', 'dark'] as const).map((theme) => (
        <div
          key={theme}
          className={`${theme === 'dark' ? 'dark ' : ''}space-y-10 bg-background p-6 text-foreground`}
        >
          <Sheet title={`${t('art.cast')}, ${t(theme)}`}>
            {keys<PersonId>(PEOPLE).map((id) => (
              <Named key={id} id={id}>
                <Art stands={id} still className="h-44" />
              </Named>
            ))}
          </Sheet>
          <Sheet title={`${t('art.acts')}, ${t(theme)}`}>
            {keys<ActId>(ACTS).map((id) => (
              <Named key={id} id={id}>
                <Art act={id} still className="h-44" />
              </Named>
            ))}
          </Sheet>
          <Sheet title={`${t('art.scenes')}, ${t(theme)}`}>
            {keys<SceneId>(SCENES).map((id) => (
              <Named key={id} id={id}>
                <Art scene={id} />
              </Named>
            ))}
          </Sheet>
          <Sheet title={`${t('art.empty')}, ${t(theme)}`}>
            {keys<StateId>(STATES).map((id) => (
              <Named key={id} id={id}>
                <div className="w-80">
                  <EmptyState
                    size="small"
                    heading="p"
                    state={id}
                    title={tEmpty(id === 'rain' ? 'cancelled' : id, { area: id })}
                  />
                </div>
              </Named>
            ))}
          </Sheet>
          <Sheet title={`${t('art.plays')}, ${t(theme)}`}>
            {Array.from({ length: PLAYS }, (_, i) => (
              <Named key={i} id={playAt(i).sport}>
                <div className="relative isolate h-60 w-80">
                  <RallyStill turn={i} />
                </div>
              </Named>
            ))}
          </Sheet>
          <Sheet title={`${t('art.icons')}, ${t(theme)}`}>
            {keys<IconId>(ICONS).map((id) => (
              <Named key={id} id={id}>
                <Icon name={id} className="mx-auto size-6" />
              </Named>
            ))}
          </Sheet>
        </div>
      ))}
    </main>
  )
}
