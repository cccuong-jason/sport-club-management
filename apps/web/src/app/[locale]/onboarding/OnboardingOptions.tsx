'use client'

import { useState } from 'react'
import { Search, ShieldPlus } from 'lucide-react'
import { CreateClubForm } from './CreateClubForm'
import { SearchClubForm } from './SearchClubForm'

export function OnboardingOptions() {
  const [mode, setMode] = useState<'choose' | 'create' | 'join'>('choose')
  if (mode === 'create') return <CreateClubForm onBack={() => setMode('choose')} />
  if (mode === 'join') return <SearchClubForm onBack={() => setMode('choose')} />
  const card =
    'flex flex-col items-start gap-3 rounded-2xl border bg-card p-6 text-left transition-colors duration-fast hover:border-action focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <button type="button" className={card} onClick={() => setMode('join')}>
        <Search className="h-8 w-8 text-pitch-ink" aria-hidden />
        <span className="text-lg font-semibold">Tôi là cầu thủ</span>
        <span className="text-sm text-muted-foreground">
          Tìm CLB của bạn và gửi yêu cầu tham gia.
        </span>
      </button>
      <button type="button" className={card} onClick={() => setMode('create')}>
        <ShieldPlus className="h-8 w-8 text-pitch-ink" aria-hidden />
        <span className="text-lg font-semibold">Tôi quản lý đội</span>
        <span className="text-sm text-muted-foreground">Tạo CLB mới, bạn sẽ là quản trị viên.</span>
      </button>
    </div>
  )
}
