'use client'

import { useTransition } from 'react'
import { Megaphone } from 'lucide-react'
import { toast } from 'sonner'
import { announceResults } from '@/app/[locale]/(main)/voting/actions'
import { Button } from '@/components/ui/button'

export function AnnounceButton({ matchId }: { matchId: string }) {
  const [pending, start] = useTransition()
  return (
    <Button
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await announceResults(matchId)
          if (r.success) toast.success(r.message)
          else toast.error(r.message)
        })
      }
    >
      <Megaphone className="mr-2 h-4 w-4" aria-hidden /> Công bố kết quả
    </Button>
  )
}
