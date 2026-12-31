'use client'

import dynamic from 'next/dynamic'

/** The editor is only for this page: its code comes after the page's own (bundle budgets). */
export const LazyEditor = dynamic(
  () => import(/* webpackChunkName: "card" */ './CardEditor').then((m) => m.CardEditor),
  {
    ssr: false,
    loading: () => (
      <div className="card-editor" aria-hidden>
        <div className="card-editor-view" />
        <div className="card-sheet" />
      </div>
    ),
  },
)
