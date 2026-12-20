'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Clock, Search, Shield, Users } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { MemberCard } from '@/components/team/MemberCard'
import { AddMemberForm } from '@/components/team/AddMemberForm'
import type { TeamMember } from './types'

interface TeamListProps {
  members: TeamMember[]
  isAdmin: boolean
  currentUserId: string
}

function Group({
  title,
  icon: Icon,
  members,
  empty,
  isAdmin,
  currentUserId,
}: {
  title: string
  icon: typeof Users
  members: TeamMember[]
  empty: string
  isAdmin: boolean
  currentUserId: string
}) {
  return (
    <Card className="h-fit">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center text-lg">
          <Icon className="mr-2 h-5 w-5" aria-hidden />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {members.length > 0 ? (
          <div className="divide-y">
            {members.map((m) => (
              <MemberCard
                key={m.userId}
                member={m}
                isAdmin={isAdmin}
                currentUserId={currentUserId}
              />
            ))}
          </div>
        ) : (
          <div className="p-6 text-center text-muted-foreground">{empty}</div>
        )}
      </CardContent>
    </Card>
  )
}

export function TeamList({ members, isAdmin, currentUserId }: TeamListProps) {
  const t = useTranslations('Team.list')
  const [searchTerm, setSearchTerm] = useState('')
  const q = searchTerm.trim().toLowerCase()
  const filtered = members.filter(
    (m) => !q || m.name.toLowerCase().includes(q) || m.position?.toLowerCase().includes(q),
  )
  const pending = filtered.filter((m) => m.status === 'pending_approval')
  const admins = filtered.filter((m) => m.role === 'admin' && m.status !== 'pending_approval')
  const players = filtered.filter((m) => m.role === 'member' && m.status !== 'pending_approval')
  const activeCount = members.filter((m) => m.status === 'active').length
  const adminCount = members.filter((m) => m.role === 'admin').length

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('summary', { active: activeCount, admins: adminCount })}
          </p>
        </div>
        <div className="relative w-full md:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label={t('searchLabel')}
            placeholder={t('searchPlaceholder')}
            className="pl-8"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
      </div>

      {isAdmin && <AddMemberForm />}

      {isAdmin && pending.length > 0 && (
        <Group
          title={t('pending')}
          icon={Clock}
          members={pending}
          empty=""
          isAdmin={isAdmin}
          currentUserId={currentUserId}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Group
          title={t('admins')}
          icon={Shield}
          members={admins}
          empty={t('noAdmins')}
          isAdmin={isAdmin}
          currentUserId={currentUserId}
        />
        <Group
          title={t('players')}
          icon={Users}
          members={players}
          empty={t('noPlayers')}
          isAdmin={isAdmin}
          currentUserId={currentUserId}
        />
      </div>
    </div>
  )
}
