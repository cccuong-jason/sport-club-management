import '../globals.css'
import { Be_Vietnam_Pro, Nunito } from 'next/font/google'
import type { ReactNode } from 'react'

import { ThemeProvider } from '@/components/theme-provider'
import { getTranslations } from 'next-intl/server'
import type { Metadata } from 'next'

// Two typefaces (DESIGN.md section 3), downloaded at build time and served from our own origin.
// Not preloaded: ten files ahead of the hero picture cost a slow phone a second of LCP. Text shows
// in the size-matched fallback until they are in.
// Nunito, extra bold only: headings, times, big numerals and the brand.
const num = Nunito({
  subsets: ['latin', 'vietnamese'],
  weight: ['800', '900'],
  variable: '--font-num',
  display: 'swap',
  preload: false,
})

const body = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-body',
  display: 'swap',
  preload: false,
})

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>
}): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'Meta' })
  const brand = (await getTranslations({ locale, namespace: 'Brand' }))('name')
  return {
    applicationName: brand,
    title: { default: `${brand} · ${t('title')}`, template: `%s · ${brand}` },
    description: t('description'),
  }
}

/**
 * The document and the theme. The client translations come with AppProviders, so the public landing
 * page loads neither the runtime nor the messages.
 */
export default async function RootLayout({
  children,
  params,
}: {
  children: ReactNode
  params: Promise<{ locale: string }>
}) {
  const resolvedParams = await params
  const locale = resolvedParams.locale

  return (
    <html lang={locale} className={`${body.variable} ${num.variable}`} suppressHydrationWarning>
      <body className="min-h-screen bg-background text-foreground font-sans antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  )
}
