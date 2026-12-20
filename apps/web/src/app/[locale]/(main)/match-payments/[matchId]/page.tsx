import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { DomainError, listMatchPayments } from '@scm/core'
import { MatchPaymentPanel } from '@/components/match-payments/MatchPaymentPanel'
import { Link } from '@/i18n/routing'
import { formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function MatchPaymentsPage(props: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await props.params
  const { ctx } = await requireClub()
  const data = await listMatchPayments(await getDb(), ctx, matchId).catch((e) => {
    if (e instanceof DomainError && (e.code === 'not_found' || e.code === 'validation_failed')) {
      notFound()
    }
    throw e
  })
  const paid = data.payments.filter((p) => p.status === 'paid')
  const collected = paid.reduce((n, p) => n + p.amount, 0)
  const t = await getTranslations('MatchPayments')

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <Link href={`/events/${matchId}`} className="text-sm text-muted-foreground hover:underline">
        ← {data.match.title}
      </Link>
      <div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {data.match.matchFee !== null
            ? `${t('perPerson', { fee: formatVnd(data.match.matchFee) })} · `
            : ''}
          {t('summary', { count: paid.length, collected: formatVnd(collected) })}
        </p>
      </div>
      <MatchPaymentPanel
        matchId={matchId}
        fee={data.match.matchFee}
        currentUserId={ctx.userId}
        isAdmin={ctx.role === 'admin'}
        payments={data.payments.map((p) => ({
          id: p.id,
          userId: p.userId,
          name: p.name,
          amount: p.amount,
          status: p.status,
          reference: p.reference,
          adminNote: p.adminNote,
          requestedAt: p.requestedAt?.toISOString() ?? null,
        }))}
      />
    </div>
  )
}
