'use client'

import { submitVote } from '@/app/[locale]/(main)/voting/actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { useState } from 'react'
import { Icon } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { useActionToast } from '@/hooks/use-action'

interface Props {
  matchId: string
  /** Active members the voter may pick (already excludes the voter). */
  members: Array<{ userId: string; name: string }>
}

/** Preset reasons. The ballot stores these ids; labels are `Voting.form.reasons.<id>`. */
const REASON_OPTIONS = ['defending', 'saves', 'spirit', 'skill', 'playmaking', 'scoring'] as const

interface SectionState {
  playerId: string
  reasons: string[]
  otherReason: string
}

export function VotingForm({ matchId, members }: Props) {
  const eligible = members
  const t = useTranslations('Voting.form')
  const show = useActionToast()

  const [votes, setVotes] = useState<{
    first: SectionState
    second: SectionState
    third: SectionState
  }>({
    first: { playerId: '', reasons: [], otherReason: '' },
    second: { playerId: '', reasons: [], otherReason: '' },
    third: { playerId: '', reasons: [], otherReason: '' },
  })

  const [isConfirmOpen, setIsConfirmOpen] = useState(false)

  const updateVote = (
    rank: 'first' | 'second' | 'third',
    field: keyof SectionState,
    value: string | string[],
  ) => {
    setVotes((prev) => ({
      ...prev,
      [rank]: { ...prev[rank], [field]: value },
    }))
  }

  const toggleReason = (rank: 'first' | 'second' | 'third', reason: string) => {
    setVotes((prev) => {
      const currentReasons = prev[rank].reasons
      const newReasons = currentReasons.includes(reason)
        ? currentReasons.filter((r) => r !== reason)
        : [...currentReasons, reason]
      return { ...prev, [rank]: { ...prev[rank], reasons: newReasons } }
    })
  }

  const handleSubmit = async () => {
    // Validate that all 3 players are selected
    if (!votes.first.playerId || !votes.second.playerId || !votes.third.playerId) {
      toast.error(t('pickThree'))
      return
    }

    // Client-side validation for unique selections
    if (
      votes.first.playerId === votes.second.playerId ||
      votes.first.playerId === votes.third.playerId ||
      votes.second.playerId === votes.third.playerId
    ) {
      toast.error(t('distinct'))
      setIsConfirmOpen(false)
      return
    }

    // Manually construct FormData since we're using complex state
    const data = new FormData()

    data.append('first', votes.first.playerId)
    data.append('firstReasons', JSON.stringify(votes.first.reasons))
    data.append('firstOtherReason', votes.first.otherReason)

    data.append('second', votes.second.playerId)
    data.append('secondReasons', JSON.stringify(votes.second.reasons))
    data.append('secondOtherReason', votes.second.otherReason)

    data.append('third', votes.third.playerId)
    data.append('thirdReasons', JSON.stringify(votes.third.reasons))
    data.append('thirdOtherReason', votes.third.otherReason)

    const result = await submitVote(matchId, data)
    show(result)
    setIsConfirmOpen(false)
  }

  // Get list of already selected players (excluding current section's selection)
  const getDisabledPlayers = (currentRank: 'first' | 'second' | 'third') => {
    const selected = []
    if (currentRank !== 'first' && votes.first.playerId) selected.push(votes.first.playerId)
    if (currentRank !== 'second' && votes.second.playerId) selected.push(votes.second.playerId)
    if (currentRank !== 'third' && votes.third.playerId) selected.push(votes.third.playerId)
    return selected
  }

  const renderSection = (
    rank: 'first' | 'second' | 'third',
    points: number,
    colorClass: string,
  ) => {
    const state = votes[rank]
    const disabledPlayers = getDisabledPlayers(rank)
    const title = t(`rank.${rank}`)

    return (
      <div className="border rounded-lg p-6 space-y-4 bg-card">
        <div className="flex items-center gap-2 mb-2">
          <Icon upright name="medal" className={`h-5 w-5 ${colorClass}`} />
          <h3 className="font-semibold text-lg">
            {title}{' '}
            <span className="text-sm font-normal text-muted-foreground">
              {t('rankPoints', { points })}
            </span>
          </h3>
        </div>

        <div className="space-y-2">
          <Label>{t('pickPlayer')}</Label>
          <Select value={state.playerId} onValueChange={(val) => updateVote(rank, 'playerId', val)}>
            <SelectTrigger>
              <SelectValue placeholder={t('pickPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {eligible.map((m) => (
                <SelectItem
                  key={m.userId}
                  value={m.userId}
                  disabled={disabledPlayers.includes(m.userId)}
                  className={disabledPlayers.includes(m.userId) ? 'opacity-50' : ''}
                >
                  {m.name} {disabledPlayers.includes(m.userId) ? t('alreadyPicked') : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-3 pt-2">
          <Label className="text-base">{t('reasonQuestion', { rank: title })}</Label>
          <div className="space-y-2">
            {REASON_OPTIONS.map((reason) => (
              <div key={reason} className="flex items-start space-x-2">
                <Checkbox
                  id={`${rank}-${reason}`}
                  checked={state.reasons.includes(reason)}
                  onCheckedChange={() => toggleReason(rank, reason)}
                />
                <Label
                  htmlFor={`${rank}-${reason}`}
                  className="text-sm font-normal cursor-pointer leading-snug"
                >
                  {t(`reasons.${reason}`)}
                </Label>
              </div>
            ))}
            <div className="flex items-center space-x-2 pt-1">
              <Checkbox
                id={`${rank}-other`}
                checked={!!state.otherReason}
                onCheckedChange={(checked) => {
                  if (!checked) updateVote(rank, 'otherReason', '')
                }}
              />
              <Label htmlFor={`${rank}-other`} className="text-sm font-normal whitespace-nowrap">
                {t('other')}
              </Label>
              <Input
                className="h-8 border-0 border-b rounded-none focus-visible:ring-0 px-0"
                placeholder={t('otherPlaceholder')}
                value={state.otherReason}
                onChange={(e) => updateVote(rank, 'otherReason', e.target.value)}
              />
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <Card className="max-w-4xl mx-auto">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>
          {t('description')}
          <br />
          {t('note')}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-8">
          {renderSection('first', 3, 'text-warning')}
          {renderSection('second', 2, 'text-muted-foreground')}
          {renderSection('third', 1, 'text-pitch-ink')}

          <Dialog open={isConfirmOpen} onOpenChange={setIsConfirmOpen}>
            <DialogTrigger asChild>
              <Button type="button" className="w-full text-lg py-6">
                {t('submit')}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t('confirmTitle')}</DialogTitle>
                <DialogDescription>{t('confirmDescription')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="secondary" onClick={() => setIsConfirmOpen(false)}>
                  {t('cancel')}
                </Button>
                <Button onClick={() => handleSubmit()}>{t('confirm')}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </form>
      </CardContent>
    </Card>
  )
}
