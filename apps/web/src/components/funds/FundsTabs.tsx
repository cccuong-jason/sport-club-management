'use client'

import { useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Segmented } from '@/components/layout/parts'

const VIEWS = ['overview', 'monthly', 'penalties'] as const
type View = (typeof VIEWS)[number]

/** The three views of the fund; each is a stack of panels. */
export function FundsTabs(props: Record<View, ReactNode>) {
  const t = useTranslations('Funds.tabs')
  const tFunds = useTranslations('Funds')
  const [view, setView] = useState<View>('overview')
  return (
    <>
      <Segmented
        label={tFunds('title')}
        options={VIEWS.map((id) => ({ id, label: t(id) }))}
        current={view}
        onPick={setView}
      />
      {props[view]}
    </>
  )
}
