'use client'

import { LogOut, Users, UserRound } from 'lucide-react'
import { useClerk } from '@clerk/nextjs'
import { useLocale, useTranslations } from 'next-intl'
import { useTheme } from 'next-themes'
import { Link, usePathname, useRouter } from '@/i18n/routing'
import { setClubContextAction } from '@/app/[locale]/(main)/settings/actions'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { monogram } from '@/lib/sport'

const THEMES = ['dark', 'light', 'system'] as const
const LOCALES = ['vi', 'en'] as const

function ClerkSignOutItem() {
  const { signOut } = useClerk()
  const t = useTranslations('Shell')
  return (
    <DropdownMenuItem onClick={() => signOut({ redirectUrl: '/' })} className="cursor-pointer">
      <LogOut className="size-4" aria-hidden />
      {t('signOut')}
    </DropdownMenuItem>
  )
}

/**
 * The avatar menu: profile, the team switcher (the top bar has no team block), teams, theme,
 * language, sign out.
 */
export function AvatarMenu({
  player,
  clubs,
  activeClubId,
  authMode,
  buttonClassName,
}: {
  player: { name: string; email: string; photoUrl: string | null }
  clubs: { clubId: string; clubName: string }[]
  activeClubId: string | null
  authMode: 'clerk' | 'test'
  buttonClassName?: string
}) {
  const t = useTranslations('Shell')
  const { theme, setTheme } = useTheme()
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname() ?? '/'
  const label = 'caps text-[0.8125rem] text-muted-foreground'

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={buttonClassName}>
        <Avatar className="size-8 rounded-[0.625rem]">
          {player.photoUrl && <AvatarImage src={player.photoUrl} alt="" />}
          <AvatarFallback className="rounded-[0.625rem] bg-stadium-raised text-xs font-bold text-stadium-foreground">
            {monogram(player.name)}
          </AvatarFallback>
        </Avatar>
        <span className="sr-only">{t('accountMenu')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <div className="px-2 py-1.5">
          <p className="truncate text-sm font-semibold">{player.name}</p>
          <p className="truncate text-xs text-muted-foreground">{player.email}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/profile" className="cursor-pointer">
            <UserRound className="size-4" aria-hidden />
            {t('profile')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/teams" className="cursor-pointer">
            <Users className="size-4" aria-hidden />
            {t('tabs.teamsMine')}
          </Link>
        </DropdownMenuItem>
        {clubs.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className={label}>{t('switchClub')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={activeClubId ?? ''}
              onValueChange={(id) => setClubContextAction(id)}
            >
              {clubs.map((c) => (
                <DropdownMenuRadioItem key={c.clubId} value={c.clubId} className="cursor-pointer">
                  <span className="truncate">{c.clubName}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className={label}>{t('theme.label')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme ?? 'system'} onValueChange={setTheme}>
          {THEMES.map((th) => (
            <DropdownMenuRadioItem key={th} value={th} className="cursor-pointer">
              {t(`theme.${th}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className={label}>{t('language.label')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={locale}
          onValueChange={(l) => router.replace(pathname, { locale: l })}
        >
          {LOCALES.map((l) => (
            <DropdownMenuRadioItem key={l} value={l} lang={l} className="cursor-pointer">
              {t(`language.${l}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {authMode === 'clerk' && (
          <>
            <DropdownMenuSeparator />
            <ClerkSignOutItem />
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
