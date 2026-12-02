'use client'

import { useState } from 'react'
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
          <h1 className="font-heading text-3xl uppercase">Thành viên</h1>
          <p className="mt-1 text-muted-foreground">
            {activeCount} thành viên • {adminCount} quản trị viên
          </p>
        </div>
        <div className="relative w-full md:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Tìm thành viên"
            placeholder="Tìm kiếm thành viên..."
            className="pl-8"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
      </div>

      {isAdmin && <AddMemberForm />}

      {isAdmin && pending.length > 0 && (
        <Group
          title="Yêu cầu tham gia"
          icon={Clock}
          members={pending}
          empty=""
          isAdmin={isAdmin}
          currentUserId={currentUserId}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Group
          title="Ban quản lý"
          icon={Shield}
          members={admins}
          empty="Không tìm thấy quản trị viên."
          isAdmin={isAdmin}
          currentUserId={currentUserId}
        />
        <Group
          title="Cầu thủ"
          icon={Users}
          members={players}
          empty="Không tìm thấy cầu thủ nào."
          isAdmin={isAdmin}
          currentUserId={currentUserId}
        />
      </div>
    </div>
  )
}
