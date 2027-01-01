'use client'

import { useTranslations } from 'next-intl'
import dynamic from 'next/dynamic'
import type { ComponentProps } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { monogram } from '@/lib/sport'

const load = () =>
  import(/* webpackChunkName: "menus" */ './AvatarMenuItems').then((m) => m.AvatarMenuItems)
const AvatarMenuItems = dynamic(load, { ssr: false })

/**
 * The avatar menu: whose account it is, then `AvatarMenuItems`. Those are fetched when a pointer or
 * the focus comes near, so that they are not in every page's first load.
 */
export function AvatarMenu({
  player,
  buttonClassName,
  ...items
}: {
  player: { name: string; email: string; photoUrl: string | null }
  buttonClassName?: string
} & ComponentProps<typeof AvatarMenuItems>) {
  const t = useTranslations('Shell')

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={buttonClassName}
        onPointerEnter={() => void load()}
        onFocus={() => void load()}
      >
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
        <AvatarMenuItems {...items} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
