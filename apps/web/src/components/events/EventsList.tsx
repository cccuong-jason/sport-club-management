'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  CardFooter,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Icon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import { formatDate } from '@/lib/format'

export interface EventListItem {
  id: string
  title: string
  type: 'match' | 'training'
  /** ISO timestamp */
  date: string
  startTime: string | null
  endTime: string | null
  location?: string | null
}

interface EventsListProps {
  events: EventListItem[]
  isAdmin?: boolean
}

export function EventsList({ events, isAdmin = false }: EventsListProps) {
  const t = useTranslations('Events')
  const locale = useLocale()
  const [searchTerm, setSearchTerm] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')

  const filteredEvents = events.filter((event) => {
    const matchesSearch =
      event.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (event.location && event.location.toLowerCase().includes(searchTerm.toLowerCase()))

    const matchesType = typeFilter === 'all' || event.type === typeFilter

    const eventDate = new Date(event.date)
    const now = new Date()
    // Reset time for date comparison
    now.setHours(0, 0, 0, 0)

    let matchesStatus = true
    if (statusFilter === 'upcoming') {
      matchesStatus = eventDate >= now
    } else if (statusFilter === 'past') {
      matchesStatus = eventDate < now
    }

    return matchesSearch && matchesType && matchesStatus
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Icon name="search" className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t('list.search')}
            className="pl-8"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="flex gap-2">
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder={t('list.typePlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('list.allTypes')}</SelectItem>
              <SelectItem value="match">{t('type.match')}</SelectItem>
              <SelectItem value="training">{t('type.training')}</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder={t('list.statusPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('list.allTime')}</SelectItem>
              <SelectItem value="upcoming">{t('list.upcoming')}</SelectItem>
              <SelectItem value="past">{t('list.past')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredEvents.length === 0 ? (
          <div className="col-span-full text-center text-muted-foreground py-8">
            {t('list.empty')}
          </div>
        ) : (
          filteredEvents.map((e) => (
            <Card key={e.id} className="flex flex-col">
              <CardHeader>
                <div className="flex items-start justify-between">
                  <div className="space-y-1">
                    <CardTitle className="text-xl">{e.title}</CardTitle>
                    <CardDescription className="info-label flex items-center gap-1 capitalize">
                      {e.type === 'match' ? (
                        <>
                          <Icon upright name="trophy" className="h-4 w-4" /> {t('type.match')}
                        </>
                      ) : (
                        <>
                          <Icon upright name="training" className="h-4 w-4" /> {t('type.training')}
                        </>
                      )}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="info-label flex-1 space-y-2">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Icon upright name="day" className="h-4 w-4" />
                  <span>{formatDate(e.date, locale, { weekday: true })}</span>
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Icon upright name="time" className="h-4 w-4" />
                  <span>
                    {e.startTime} - {e.endTime}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Icon upright name="place" className="h-4 w-4" />
                  <span>{e.location || t('locationUnknown')}</span>
                </div>
              </CardContent>
              <CardFooter className="flex flex-wrap gap-2 pt-4 border-t">
                <Button variant="secondary" size="sm" asChild>
                  <Link href={`/events/${e.id}`}>{t('links.details')}</Link>
                </Button>
                {isAdmin && (
                  <Button variant="secondary" size="sm" asChild>
                    <Link href={`/attendance/${e.id}`}>{t('links.attendance')}</Link>
                  </Button>
                )}
                {e.type === 'match' && (
                  <>
                    <Button variant="secondary" size="sm" asChild>
                      <Link href={`/voting/${e.id}`}>{t('links.voting')}</Link>
                    </Button>
                    <Button variant="secondary" size="sm" asChild>
                      <Link href={`/match-payments/${e.id}`}>{t('links.payments')}</Link>
                    </Button>
                  </>
                )}
              </CardFooter>
            </Card>
          ))
        )}
      </div>
    </div>
  )
}
