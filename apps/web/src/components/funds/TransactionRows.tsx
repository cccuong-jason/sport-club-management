import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type TransactionRow = {
  id: string
  title: string
  /** The day, who it was. */
  note: ReactNode
  expense: boolean
  /** Formatted, without its sign. */
  sum: string
}

/** Money in and out of the fund, a row each. */
export function TransactionRows({ rows }: { rows: TransactionRow[] }) {
  return (
    <ul className="tasks">
      {rows.map((r) => (
        <li key={r.id}>
          <span className="task-words">
            <b>{r.title}</b>
            {r.note && <span>{r.note}</span>}
          </span>
          <span className={cn('task-end', r.expense ? 'text-danger' : 'text-success')}>
            {r.expense ? '\u2212' : '+'}
            {r.sum}
          </span>
        </li>
      ))}
    </ul>
  )
}
