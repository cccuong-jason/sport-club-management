import type { ReactNode } from 'react'

/** One question of the form, or a few that belong together. */
export function FormPanel({
  id,
  title,
  aside,
  say,
  children,
}: {
  id: string
  title: string
  aside?: ReactNode
  say?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="panel form-panel">
      <div>
        <div className="form-panel-head">
          <h2 id={id} className="panel-title">
            {title}
          </h2>
          {aside && <b>{aside}</b>}
        </div>
        {say && <p className="panel-say">{say}</p>}
      </div>
      {children}
    </section>
  )
}
