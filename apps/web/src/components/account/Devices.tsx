import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useId, useState } from 'react'
import { Icon } from '@/components/icons/Icon'
import { formatDateTime } from '@/lib/format'
import type { AccountPort, Device } from './ports'
import type { useProof } from './use-proof'
import { useTask } from './use-task'

/** Where the account is signed in. Not a late chunk: each one costs every page some bytes of the runtime. */
export default function Devices({
  port,
  guard,
}: {
  port: AccountPort
  guard: ReturnType<typeof useProof>['guard']
}) {
  const t = useTranslations('Account.page.devices')
  const tl = useTranslations('Lead.account')
  const locale = useLocale()
  // Clerk answers this list from memory, so what was signed out is taken off here.
  const [list, setList] = useState<Device[] | null>(null)
  const task = useTask()
  const load = () =>
    task.run(async () => {
      const { error, devices } = await port.devices()
      if (devices) setList([...devices].sort((a, b) => Number(b.current) - Number(a.current)))
      return { error }
    })
  useEffect(() => {
    void load()
    // Once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const end = (ids: string[], done: string) =>
    task.run(async () => {
      for (const id of ids) {
        const { error } = await guard(() => port.endDevice(id))
        if (error) return { error }
        setList((l) => l!.filter((d) => d.id !== id))
      }
      return { done }
    })
  const others = (list ?? []).filter((d) => !d.current)
  const nameOf = (d: Device) =>
    [d.browser, d.system].filter(Boolean).join(', ') || t(d.mobile ? 'phone' : 'computer')
  const here = list?.find((d) => d.current)
  const [hereId, othersId] = [useId(), useId()]
  return (
    <>
      {here && (
        <section aria-labelledby={hereId} className="panel">
          <div className="this-device">
            {/* eslint-disable-next-line @next/next/no-img-element -- a small versioned SVG */}
            <img
              src={`/sport/account-${here.mobile ? 'phone' : 'computer'}.v1.svg`}
              alt=""
              width={here.mobile ? 104 : 176}
              height={here.mobile ? 182 : 128}
              data-wide={here.mobile ? undefined : ''}
            />
            <div>
              <h2 id={hereId} className="panel-title">
                {t('this')}
              </h2>
              <p className="device-name">{nameOf(here)}</p>
              {here.place && (
                <p className="device-place">
                  <Icon upright name="place" className="size-5" />
                  {here.place}
                </p>
              )}
            </div>
          </div>
        </section>
      )}
      <section aria-labelledby={othersId} className="panel">
        <h2 id={othersId} className="panel-title">
          {t('title')}
        </h2>
        {list === null ? (
          !task.problem && <p className="panel-text">{t('loading')}</p>
        ) : others.length === 0 ? (
          <p className="panel-text">{t('none')}</p>
        ) : (
          <>
            <p className="panel-say">{tl('devices')}</p>
            <ul>
              {others.map((d) => (
                <li key={d.id} className="panel-row">
                  <div>
                    <b>{nameOf(d)}</b>
                    <p>
                      {[t('seen', { when: formatDateTime(d.seenAt, locale) }), d.place]
                        .filter(Boolean)
                        .join('. ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    aria-disabled={task.busy}
                    aria-label={t('endOne', { device: nameOf(d) })}
                    onClick={() => void end([d.id], t('ended'))}
                  >
                    {t('end')}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {task.words}
        {list === null && task.problem && (
          <button type="button" className="btn btn-secondary" onClick={() => void load()}>
            {t('retry')}
          </button>
        )}
        {others.length > 1 && (
          <button
            type="button"
            className="btn btn-secondary panel-all"
            aria-disabled={task.busy}
            onClick={() =>
              void end(
                others.map((d) => d.id),
                t('endedAll'),
              )
            }
          >
            <Icon name="leave" className="size-5" />
            {t('endAll')}
          </button>
        )}
      </section>
    </>
  )
}
