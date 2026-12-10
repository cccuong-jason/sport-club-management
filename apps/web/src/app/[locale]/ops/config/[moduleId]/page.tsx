import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { getConfigModule, isOpsPortalError } from '@scm/core'
import { ActionButton } from '@/components/ops/ActionButton'
import { ConfigEditor, type ConfigField } from '@/components/ops/ConfigEditor'
import { PageTitle, StatusBadge } from '@/components/ops/ui'
import { formatDateTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireStaff } from '@/lib/server/staff'
import { previewConfigAction, publishConfigAction, rollbackConfigAction } from '../../actions'

const IDENT = /^[A-Za-z][A-Za-z0-9_]*$/

/**
 * Editable leaves of a document. Objects keyed by identifiers are opened up; maps keyed by data
 * (hosts, ids with dots or dashes), empty objects and arrays are edited as JSON.
 */
function fieldsOf(value: unknown, segments: string[] = []): ConfigField[] {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value).sort()
    if (segments.length > 0 && (keys.length === 0 || !keys.every((k) => IDENT.test(k)))) {
      return [{ segments, kind: 'json', value }]
    }
    return keys.flatMap((k) => fieldsOf((value as Record<string, unknown>)[k], [...segments, k]))
  }
  if (typeof value === 'number') return [{ segments, kind: 'number', value }]
  if (typeof value === 'boolean') return [{ segments, kind: 'boolean', value }]
  if (typeof value === 'string') return [{ segments, kind: 'string', value }]
  return [{ segments, kind: 'json', value }]
}

const show = (v: unknown) => (v === undefined ? '' : JSON.stringify(v))

export default async function OpsConfigModulePage({
  params,
}: {
  params: Promise<{ moduleId: string }>
}) {
  const staff = await requireStaff('viewer')
  const { moduleId } = await params
  let m
  try {
    m = await getConfigModule(await getDb(), moduleId, { historyLimit: 30 })
  } catch (e) {
    if (isOpsPortalError(e)) notFound()
    throw e
  }
  const [t, locale] = await Promise.all([getTranslations('Ops'), getLocale()])
  const isAdmin = staff.actor.role === 'admin'
  const effective = m.effective as Record<string, unknown>
  return (
    <>
      <PageTitle
        title={m.id}
        description={t(`config.modules.${m.id}` as 'config.modules.discovery')}
      />
      <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">{t('columns.version')}</dt>
          <dd>{m.version === 0 ? t('config.defaults') : m.version}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('columns.state')}</dt>
          <dd>
            <StatusBadge
              status={m.status === 'ok' ? 'succeeded' : 'failed'}
              label={t(`config.status.${m.status}`)}
            />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('columns.consumers')}</dt>
          <dd className="text-xs">
            {m.liveConsumers.length === 0 ? t('config.noConsumers') : m.liveConsumers.join(', ')}
          </dd>
        </div>
        {m.envOverrides.length > 0 && (
          <div>
            <dt className="text-muted-foreground">{t('config.envOverrides')}</dt>
            <dd className="font-mono text-xs">{m.envOverrides.join(', ')}</dd>
          </div>
        )}
      </dl>
      {m.status === 'invalid' && (
        <p
          role="alert"
          className="rounded-md border border-destructive p-3 text-sm text-destructive"
        >
          {t('config.invalidStored')}
        </p>
      )}
      {!isAdmin && <p className="text-sm text-muted-foreground">{t('config.readOnly')}</p>}
      <ConfigEditor
        moduleId={m.id}
        fields={fieldsOf(effective)}
        base={effective}
        version={m.version}
        canEdit={isAdmin}
        preview={previewConfigAction}
        publish={publishConfigAction}
      />
      <section aria-labelledby="cfg-history" className="space-y-3">
        <h2 id="cfg-history" className="text-lg font-semibold">
          {t('config.history')}
        </h2>
        {m.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('config.noHistory')}</p>
        ) : (
          <ol className="space-y-3">
            {m.history.map((h) => (
              <li key={h.version} className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold">
                    {t('config.versionN', { version: h.version })}
                  </span>
                  <span className="text-muted-foreground">
                    {h.kind === 'rollback'
                      ? t('config.rolledBackTo', { version: h.rollbackOf ?? 0 })
                      : t('config.published')}
                  </span>
                  <span className="text-muted-foreground">
                    {formatDateTime(h.createdAt, locale)}
                  </span>
                  <span className="break-all font-mono text-xs text-muted-foreground">
                    {h.createdBy}
                  </span>
                  {isAdmin && h.version !== m.version && (
                    <ActionButton
                      className="ml-auto"
                      action={rollbackConfigAction.bind(null, m.id, {
                        toVersion: h.version,
                        baseVersion: m.version,
                      })}
                      confirm={t('config.rollbackConfirm', { version: h.version })}
                    >
                      {t('config.rollbackTo', { version: h.version })}
                    </ActionButton>
                  )}
                </div>
                {h.note && <p className="text-sm">{h.note}</p>}
                {h.changes.length > 0 && (
                  <ul className="space-y-1 font-mono text-xs">
                    {h.changes.map((c) => (
                      <li key={c.path} className="break-all">
                        {c.path}: <span className="text-muted-foreground">{show(c.before)}</span>{' '}
                        {'->'} {show(c.after)}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
        {isAdmin && m.version > 0 && (
          <ActionButton
            action={rollbackConfigAction.bind(null, m.id, { toVersion: 0, baseVersion: m.version })}
            confirm={t('config.rollbackConfirm', { version: 0 })}
          >
            {t('config.restoreDefaults')}
          </ActionButton>
        )}
      </section>
    </>
  )
}
