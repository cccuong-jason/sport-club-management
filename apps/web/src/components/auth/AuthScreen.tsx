import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Court } from '@/components/brand/Court'
import { Logo } from '@/components/brand/Logo'
import { Art } from '@/components/art/Art'
import { sportStyle } from '@/components/sport-art/SportArt'

/**
 * Sign-in and sign-up (ADR 0061): the form on a plain page, beside (on a phone under) a court with
 * somebody who waves them in. The logo leads back to the start page.
 */
export async function AuthScreen({ children }: { children: ReactNode }) {
  const [t, locale] = await Promise.all([getTranslations('Brand'), getLocale()])
  return (
    <div className="auth-screen">
      <div className="auth-court" style={sportStyle('football')} data-stage>
        <Court sport="football" />
        <Link href={`/${locale}`} className="flex min-h-11 items-center self-start rounded-lg">
          <Logo name={t('name')} />
        </Link>
        <Art act="wave" className="auth-player" />
      </div>
      <main className="auth-form">{children}</main>
    </div>
  )
}
