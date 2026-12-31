import { getLocale, getTranslations } from 'next-intl/server'
import { SCORING, listSeasons, seasonStandings } from '@scm/core'
import { GroundHead, Panel, Segmented } from '@/components/layout/parts'
import { SheetButton } from '@/components/layout/Sheet'
import { CreateSeasonForm } from '@/components/seasons/CreateSeasonForm'
import { SeasonPicker } from '@/components/seasons/SeasonPicker'
import { formatDate, intlLocale } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function SeasonsPage(props: { searchParams: Promise<{ season?: string }> }) {
  const { season: seasonParam } = await props.searchParams
  const { ctx } = await requireClub()
  const db = await getDb()
  const seasons = await listSeasons(db, ctx)
  const selected = seasons.find((s) => s.id === seasonParam) ?? null
  const [rows, t, locale] = await Promise.all([
    seasonStandings(db, ctx, selected?.id ?? null),
    getTranslations('Seasons'),
    getLocale(),
  ])
  const tl = await getTranslations('Lead.team')
  const fmt = new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 })
  const options = [
    { id: '', label: t('all'), href: '/seasons' },
    ...seasons.map((s) => ({ id: s.id, label: s.name, href: `/seasons?season=${s.id}` })),
  ]
  const picker = { label: t('chooseSeason'), options, current: selected?.id ?? '' }

  return (
    <div className="panels">
      <GroundHead
        back={{ href: '/team', label: tl('back') }}
        title={t('title')}
        lead={
          selected
            ? tl('season', {
                from: formatDate(selected.startDate, locale),
                to: formatDate(selected.endDate, locale),
              })
            : tl('seasonsAll')
        }
      >
        {ctx.role === 'admin' && (
          <SheetButton label={t('createTitle')} title={t('createTitle')} text={tl('createSeason')}>
            <CreateSeasonForm />
          </SheetButton>
        )}
      </GroundHead>
      <Panel>
        {seasons.length > 0 && (
          <div className="mb-3">
            {options.length <= 3 ? <Segmented {...picker} /> : <SeasonPicker {...picker} />}
          </div>
        )}
        {rows.length === 0 ? (
          <p className="panel-note mt-0">{t('noMembers')}</p>
        ) : (
          <table className="info-table club-table">
            <thead>
              <tr>
                <th data-words>#</th>
                <th data-words>{t('columns.player')}</th>
                <th data-part>{t('columns.mvp')}</th>
                <th data-part>{t('columns.present')}</th>
                <th data-part>{t('columns.attendance')}</th>
                <th>{t('columns.total')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.userId}>
                  <td data-words data-big>
                    {i + 1}
                  </td>
                  <td data-words>
                    {r.name}
                    <small>
                      {t('parts', {
                        mvp: r.mvpPoints,
                        present: r.present,
                        attendance: fmt.format(r.attendancePoints),
                      })}
                    </small>
                  </td>
                  <td data-part>{r.mvpPoints}</td>
                  <td data-part>{r.present}</td>
                  <td data-part>{fmt.format(r.attendancePoints)}</td>
                  <td data-big>{fmt.format(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      <Panel
        id="scoring"
        title={t('scoringTitle')}
        text={t('scoring', {
          first: SCORING.placement[1],
          second: SCORING.placement[2],
          third: SCORING.placement[3],
          present: SCORING.attendance.present,
          divisor: SCORING.seasonAttendanceDivisor,
        })}
      />
    </div>
  )
}
