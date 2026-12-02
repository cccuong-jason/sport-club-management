'use client'

import { useEffect, useState, useTransition } from 'react'
import { Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SPORT_LABELS } from '@/lib/format'
import { joinClubAction, searchClubsAction } from './actions'

type Club = { id: string; name: string; sport: string }

export function SearchClubForm({ onBack }: { onBack: () => void }) {
  const [query, setQuery] = useState('')
  const [sport, setSport] = useState('all')
  const [results, setResults] = useState<Club[]>([])
  const [searching, setSearching] = useState(false)
  const [joining, start] = useTransition()

  useEffect(() => {
    const t = setTimeout(async () => {
      setSearching(true)
      try {
        const r = await searchClubsAction(query, sport === 'all' ? undefined : sport)
        setResults(r.clubs)
      } finally {
        setSearching(false)
      }
    }, 350)
    return () => clearTimeout(t)
  }, [query, sport])

  return (
    <div className="space-y-4 text-left">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Tên CLB"
            placeholder="Tìm theo tên CLB..."
            className="h-11 pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          aria-label="Môn thể thao"
          value={sport}
          onChange={(e) => setSport(e.target.value)}
          className="h-11 rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="all">Tất cả môn</option>
          {Object.entries(SPORT_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <ul className="space-y-2" aria-busy={searching}>
        {results.map((c) => (
          <li
            key={c.id}
            className="flex items-center justify-between gap-2 rounded-xl border bg-card p-4"
          >
            <div>
              <p className="font-semibold">{c.name}</p>
              <p className="text-xs text-muted-foreground">{SPORT_LABELS[c.sport] ?? c.sport}</p>
            </div>
            <Button
              disabled={joining}
              onClick={() =>
                start(async () => {
                  const r = await joinClubAction(c.id)
                  if (r && !r.success) toast.error(r.message)
                })
              }
            >
              Xin tham gia
            </Button>
          </li>
        ))}
      </ul>
      {!searching && results.length === 0 && (
        <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">
          Không tìm thấy CLB công khai nào.
        </p>
      )}
      <Button variant="outline" onClick={onBack}>
        Quay lại
      </Button>
    </div>
  )
}
