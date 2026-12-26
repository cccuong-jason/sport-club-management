import '../globals.css'
import type { ReactNode } from 'react'

import { ThemeProvider } from '@/components/theme-provider'
import { seoSiteUrl } from '@/lib/server/seo'
import { getTranslations } from 'next-intl/server'
import type { Metadata } from 'next'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>
}): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'Meta' })
  const brand = (await getTranslations({ locale, namespace: 'Brand' }))('name')
  return {
    metadataBase: new URL(seoSiteUrl()),
    applicationName: brand,
    title: { default: `${t('title')} · ${brand}`, template: `%s · ${brand}` },
    description: t('description'),
    openGraph: {
      siteName: brand,
      type: 'website',
      images: [
        {
          url: `/icons/share-${locale}.png`,
          width: 1200,
          height: 630,
          alt: `${brand}: ${t('share.title')} ${t('share.line')}`,
        },
      ],
    },
    twitter: { card: 'summary_large_image' },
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
    <html lang={locale} suppressHydrationWarning>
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
