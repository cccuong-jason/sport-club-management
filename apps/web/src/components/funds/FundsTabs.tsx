'use client'

import { useTranslations } from 'next-intl'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

interface Props {
  overview: React.ReactNode
  monthly: React.ReactNode
  penalties: React.ReactNode
}

export function FundsTabs({ overview, monthly, penalties }: Props) {
  const t = useTranslations('Funds.tabs')
  return (
    <Tabs defaultValue="overview" className="space-y-4">
      {/* On a narrow phone the three share the width and a long word takes two lines. */}
      <TabsList className="h-auto max-w-full [&>button]:min-w-0 [&>button]:whitespace-normal">
        <TabsTrigger value="overview">{t('overview')}</TabsTrigger>
        <TabsTrigger value="monthly">{t('monthly')}</TabsTrigger>
        <TabsTrigger value="penalties">{t('penalties')}</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="space-y-4">
        {overview}
      </TabsContent>
      <TabsContent value="monthly" className="space-y-4">
        {monthly}
      </TabsContent>
      <TabsContent value="penalties" className="space-y-4">
        {penalties}
      </TabsContent>
    </Tabs>
  )
}
