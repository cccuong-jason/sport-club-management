'use client'

import {
  BarChart,
  Calendar,
  Check,
  ChevronUp,
  ChevronsUpDown,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Medal,
  Trophy,
  User,
  Users,
  Wallet,
} from 'lucide-react'
import { useClerk } from '@clerk/nextjs'
import { Link, usePathname } from '@/i18n/routing'
import { setClubContextAction } from '@/app/[locale]/(main)/settings/actions'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from '@/components/ui/sidebar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { SPORT_LABELS } from '@/lib/format'

export type SidebarMembership = {
  clubId: string
  clubName: string
  sport: string
  role: 'admin' | 'member'
  status: string
}

export type SidebarProps = {
  activeClubId: string
  isAdmin: boolean
  memberships: SidebarMembership[]
  user: { name: string; email: string; photoUrl: string | null }
  authMode: 'clerk' | 'test'
}

function ClerkSignOutItem() {
  const { signOut } = useClerk()
  return (
    <DropdownMenuItem onClick={() => signOut({ redirectUrl: '/' })}>
      <LogOut className="mr-2 h-4 w-4" />
      <span>Đăng xuất</span>
    </DropdownMenuItem>
  )
}

export function AppSidebar({ activeClubId, isAdmin, memberships, user, authMode }: SidebarProps) {
  const pathname = usePathname()
  const active = memberships.find((m) => m.clubId === activeClubId)
  const items = [
    { title: 'Tổng quan', url: '/dashboard', icon: LayoutDashboard },
    { title: 'Thành viên', url: '/team', icon: Users },
    { title: 'Sự kiện', url: '/events', icon: Trophy },
    { title: 'Lịch', url: '/calendar', icon: Calendar },
    { title: 'Bình chọn MVP', url: '/voting', icon: Medal },
    { title: 'Mùa giải', url: '/seasons', icon: ListOrdered },
    { title: 'Quỹ đội', url: '/funds', icon: Wallet },
    ...(isAdmin ? [{ title: 'Báo cáo', url: '/reports/attendance', icon: BarChart }] : []),
  ]
  const isActive = (url: string) =>
    url === '/dashboard' ? pathname === url : pathname?.startsWith(url)

  return (
    <Sidebar>
      <SidebarHeader>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-action text-action-foreground">
                <Trophy className="size-4" aria-hidden />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">
                  {active?.clubName ?? 'Chưa chọn CLB'}
                </span>
                <span className="truncate text-xs opacity-80">
                  {active
                    ? `${SPORT_LABELS[active.sport] ?? active.sport} · ${active.role === 'admin' ? 'Quản trị' : 'Thành viên'}`
                    : ''}
                </span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" aria-hidden />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">Đổi CLB</div>
            {memberships
              .filter((m) => m.status === 'active')
              .map((m) => (
                <DropdownMenuItem
                  key={m.clubId}
                  onClick={() => setClubContextAction(m.clubId)}
                  className="flex cursor-pointer items-center gap-2 p-2"
                >
                  <div className="flex flex-1 flex-col">
                    <span className="text-sm font-semibold">{m.clubName}</span>
                    <span className="text-xs text-muted-foreground">
                      {SPORT_LABELS[m.sport] ?? m.sport} ·{' '}
                      {m.role === 'admin' ? 'Quản trị' : 'Thành viên'}
                    </span>
                  </div>
                  {m.clubId === activeClubId && (
                    <Check className="ml-auto size-4 text-action-ink" aria-label="Đang chọn" />
                  )}
                </DropdownMenuItem>
              ))}
            <DropdownMenuItem asChild>
              <Link href="/onboarding" className="cursor-pointer p-2 text-sm">
                Tạo hoặc tham gia CLB khác
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarHeader>
      <SidebarSeparator />
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Menu</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {items.map((item) => (
                <SidebarMenuItem key={item.url}>
                  <SidebarMenuButton asChild isActive={isActive(item.url)}>
                    <Link href={item.url}>
                      <item.icon aria-hidden />
                      <span>{item.title}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton className="h-12">
                  <Avatar className="h-8 w-8 rounded-lg">
                    {user.photoUrl && <AvatarImage src={user.photoUrl} alt="" />}
                    <AvatarFallback className="rounded-lg text-foreground">
                      {user.name.charAt(0).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-semibold">{user.name}</span>
                    <span className="truncate text-xs opacity-80">{user.email}</span>
                  </div>
                  <ChevronUp className="ml-auto" aria-hidden />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" className="w-[--radix-popper-anchor-width]">
                <DropdownMenuItem asChild>
                  <Link href="/profile">
                    <User className="mr-2 h-4 w-4" aria-hidden />
                    <span>Hồ sơ</span>
                  </Link>
                </DropdownMenuItem>
                {authMode === 'clerk' && <ClerkSignOutItem />}
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}
