import { useTranslations } from 'next-intl'
import { Icon } from '@/components/icons/Icon'
import { Choice } from '@/components/play/Choice'
import { Count } from './Count'
import type { GameDraft } from './game-draft'

/** What most games leave as it is, closed until somebody opens it: who may come, how, and until when. */
export function RulesPanel({
  draft,
  cutoffMax,
  club,
  onChange,
}: {
  draft: GameDraft
  cutoffMax: number
  club: { name: string } | null
  onChange: (next: Partial<GameDraft>) => void
}) {
  const t = useTranslations('GameForm')
  return (
    <details className="panel more-rules group">
      <summary>
        <span className="min-w-0">
          <span className="panel-title block">{t('rules')}</span>
          <span className="panel-say block">{t('rulesHint')}</span>
        </span>
        <Icon
          name="down"
          className="size-6 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="form-panel mt-5">
        <h3 className="form-label">{t('genderMix')}</h3>
        <Choice
          name="genderMix"
          label={t('genderMix')}
          look="tiles"
          value={draft.gender || 'any'}
          onPick={(g) => onChange({ gender: g === 'any' ? '' : g })}
          options={(['any', 'mixed', 'men', 'women'] as const).map((g) => ({
            id: g,
            label: t(`gender.${g}`),
          }))}
        />
        <h3 className="form-label">{t('joinMode')}</h3>
        <Choice
          name="joinMode"
          label={t('joinMode')}
          look="tiles"
          value={draft.joinMode}
          onPick={(joinMode) => onChange({ joinMode })}
          options={(['instant', 'request'] as const).map((m) => ({
            id: m,
            label: t(`joinModes.${m}`),
            hint: t(`joinModeHints.${m}`),
          }))}
        />
        <h3 className="form-label">{t('visibility')}</h3>
        <Choice
          name="visibility"
          label={t('visibility')}
          look="tiles"
          value={draft.visibility}
          onPick={(visibility) => onChange({ visibility })}
          options={(['public', 'unlisted'] as const).map((v) => ({
            id: v,
            label: t(`visibilities.${v}`),
          }))}
        />
        <div>
          <label htmlFor="cutoff" className="form-label">
            {t('cutoff')}
          </label>
          <Count
            id="cutoff"
            value={draft.cutoff}
            onChange={(cutoff) => onChange({ cutoff })}
            min={0}
            max={cutoffMax}
            less={t('fewer', { what: t('hours') })}
            more={t('more', { what: t('hours') })}
            describedBy="cutoff-hint"
          />
          <p id="cutoff-hint" className="field-hint">
            {t('cutoffHint')}
          </p>
        </div>
        {club && (
          <label className="check">
            <input
              type="checkbox"
              checked={draft.forClub}
              onChange={(e) => onChange({ forClub: e.target.checked })}
            />
            {t('forClub', { club: club.name })}
          </label>
        )}
      </div>
    </details>
  )
}
