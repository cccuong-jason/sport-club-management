import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { DomainError, listMatchPayments } from '@scm/core'
import { Panel, Stage, StatRow } from '@/components/layout/parts'
import { MatchPaymentPanel } from '@/components/match-payments/MatchPaymentPanel'
import { formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function MatchPaymentsPage(props: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await props.params
  const { session, ctx } = await requireClub()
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
    <>
      <Stage
        sport={session.activeClub!.sport}
        back={{ href: `/events/${matchId}`, label: data.match.title }}
        line={data.match.title}
        title={t('title')}
      />
      <div className="panels">
        <Panel>
          <div data-sums>
            <StatRow
              label={t('title')}
              stats={[
                ...(data.match.matchFee === null
                  ? []
                  : [{ label: t('fee'), value: formatVnd(data.match.matchFee) }]),
                { label: t('collected', { count: paid.length }), value: formatVnd(collected) },
              ]}
            />
          </div>
        </Panel>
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
    </>
  )
}
