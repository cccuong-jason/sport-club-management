import { Icon } from '@/components/icons/Icon'
import { getLocale, getTranslations } from 'next-intl/server'
import { listEvents } from '@scm/core'
import { Card, CardContent } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function VotingPage() {
  const { ctx } = await requireClub()
  const matches = (
    await listEvents(await getDb(), ctx, { type: 'match', to: new Date() })
  ).reverse()
  const t = await getTranslations('Voting')
  const locale = await getLocale()

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      {matches.length === 0 ? (
        <p className="text-muted-foreground">{t('noMatches')}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {matches.map((m) => (
            <li key={m.id}>
              <Link href={`/voting/${m.id}`} className="block">
                <Card className="transition-colors duration-fast hover:bg-muted/50">
                  <CardContent className="flex items-center gap-3 p-4">
                    <Icon upright name="medal" className="h-6 w-6 shrink-0 text-pitch-ink" />
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{m.title}</p>
                      <p className="text-sm text-muted-foreground">
                        {formatDate(m.startsAt, locale, { weekday: true })}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
