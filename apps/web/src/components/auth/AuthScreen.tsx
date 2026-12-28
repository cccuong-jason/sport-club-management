import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Logo } from '@/components/brand/Logo'
import { Rally } from '@/components/art/rally/Rally'

/**
 * Sign-in and sign-up (ADR 0061, 0068): the form on a plain page, beside (on a phone under) a banner
 * where one ball goes through every sport. The logo leads back to the start page.
 */
export async function AuthScreen({ children }: { children: ReactNode }) {
  const [t, locale] = await Promise.all([getTranslations('Brand'), getLocale()])
  return (
    <div className="auth-screen">
      <div className="auth-court">
        <Rally />
        <Link href={`/${locale}`} className="flex min-h-11 items-center self-start rounded-lg">
          <Logo name={t('name')} />
        </Link>
      </div>
      <main className="auth-form">{children}</main>
    </div>
  )
}
