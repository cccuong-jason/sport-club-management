'use client'

import { Icon } from '@/components/icons/Icon'
import { useClerk } from '@clerk/nextjs'
import { useLocale, useTranslations } from 'next-intl'
import { useTheme } from 'next-themes'
import { endPush } from '@/components/notifications/end-push'
import { Link, usePathname, useRouter } from '@/i18n/routing'
import { setClubContextAction } from '@/app/[locale]/(main)/settings/actions'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'

const THEMES = ['dark', 'light', 'system'] as const
const LOCALES = ['vi', 'en'] as const

function ClerkSignOutItem() {
  const { signOut } = useClerk()
  const t = useTranslations('Shell')
  return (
    <DropdownMenuItem
      onClick={() => void endPush().then(() => signOut({ redirectUrl: '/' }))}
      className="cursor-pointer"
    >
      <Icon name="leave" className="size-4" />
      {t('signOut')}
    </DropdownMenuItem>
  )
}

/**
 * What stands in the avatar menu under the name: Home, profile, teams, the team switcher (the top bar has
 * no team block), theme, language, sign out. Loaded when the menu is first reached (`AvatarMenu`).
 */
export function AvatarMenuItems({
  clubs,
  activeClubId,
  authMode,
}: {
  clubs: { clubId: string; clubName: string }[]
  activeClubId: string | null
  authMode: 'clerk' | 'test'
}) {
  const t = useTranslations('Shell')
  const { theme, setTheme } = useTheme()
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname() ?? '/'
  const label = 'caps text-[0.8125rem] text-muted-foreground'

  return (
    <>
      <DropdownMenuItem asChild>
        <Link href="/home" className="cursor-pointer">
          <Icon name="day" className="size-4" />
          {t('sections.home')}
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem asChild>
        <Link href="/profile" className="cursor-pointer">
          <Icon name="person" className="size-4" />
          {t('profile')}
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem asChild>
        <Link href="/profile/account" className="cursor-pointer">
          <Icon name="settings" className="size-4" />
          {t('tabs.profileAccount')}
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem asChild>
        <Link href="/teams" className="cursor-pointer">
          <Icon name="people" className="size-4" />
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
    </>
  )
}
