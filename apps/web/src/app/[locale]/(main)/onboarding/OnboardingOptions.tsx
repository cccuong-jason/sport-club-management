'use client'

import { useState } from 'react'
import { Search, ShieldPlus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { CreateClubForm } from './CreateClubForm'
import { SearchClubForm } from './SearchClubForm'

export function OnboardingOptions() {
  const [mode, setMode] = useState<'choose' | 'create' | 'join'>('choose')
  const t = useTranslations('Onboarding.options')
  if (mode === 'create') return <CreateClubForm onBack={() => setMode('choose')} />
  if (mode === 'join') return <SearchClubForm onBack={() => setMode('choose')} />
  const card =
    'flex flex-col items-start gap-3 rounded-lg border bg-card p-6 text-left transition-colors duration-fast hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <button type="button" className={card} onClick={() => setMode('join')}>
        <Search className="h-8 w-8 text-action-ink" aria-hidden />
        <span className="text-lg font-semibold">{t('player')}</span>
        <span className="text-sm text-muted-foreground">{t('playerHint')}</span>
      </button>
      <button type="button" className={card} onClick={() => setMode('create')}>
        <ShieldPlus className="h-8 w-8 text-action-ink" aria-hidden />
        <span className="text-lg font-semibold">{t('manager')}</span>
        <span className="text-sm text-muted-foreground">{t('managerHint')}</span>
      </button>
    </div>
  )
}
