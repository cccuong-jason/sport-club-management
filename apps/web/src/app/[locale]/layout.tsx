import '../globals.css'
import { Anton, Be_Vietnam_Pro } from 'next/font/google'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'

import { ThemeProvider } from '@/components/theme-provider'
import { NextIntlClientProvider } from 'next-intl'
import { getMessages, getTranslations } from 'next-intl/server'
import type { Metadata } from 'next'

const display = Anton({
  subsets: ['latin', 'vietnamese'],
  weight: '400',
  variable: '--font-display',
  display: 'swap',
})

const body = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-body',
  display: 'swap',
})

/*
 * Match-card type (DESIGN.md section 9), self-hosted from exact-pinned Fontsource packages
 * (docs/third-party.md). Oswald 700 comes as two faces split by unicode-range, latin and
 * Vietnamese; `font-label` stacks them so each character takes the face that has it. Neither
 * face gets a metric fallback of its own: a fallback that covers every character would catch the
 * Vietnamese ones before the second face. Share Tech Mono has no Vietnamese and sets only digits
 * and the colon of the LED clock. None is preloaded: they only appear on match cards. The
 * unicode ranges are Fontsource's own (font loader options must be literals).
 */
const label = localFont({
  src: '../../../node_modules/@fontsource/oswald/files/oswald-latin-700-normal.woff2',
  weight: '700',
  variable: '--font-label',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      value:
        'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
    },
  ],
})

const labelVi = localFont({
  src: '../../../node_modules/@fontsource/oswald/files/oswald-vietnamese-700-normal.woff2',
  weight: '700',
  variable: '--font-label-vi',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      value:
        'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB',
    },
  ],
})

const led = localFont({
  src: '../../../node_modules/@fontsource/share-tech-mono/files/share-tech-mono-latin-400-normal.woff2',
  weight: '400',
  variable: '--font-led',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0030-003A' }],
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

export default async function RootLayout({
  children,
  params,
}: {
  children: ReactNode
  params: Promise<{ locale: string }>
}) {
  const resolvedParams = await params
  const locale = resolvedParams.locale
  const messages = await getMessages()

  return (
    <html
      lang={locale}
      className={`${display.variable} ${body.variable} ${label.variable} ${labelVi.variable} ${led.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-background text-foreground font-sans antialiased">
        <NextIntlClientProvider messages={messages}>
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
          >
            {children}
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
