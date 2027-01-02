import type { Metadata } from 'next'
import { LegalDocument, legalMetadata } from '@/components/legal/LegalDocument'

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return legalMetadata('privacy', (await params).locale)
}

export default function PrivacyPage() {
  return <LegalDocument page="privacy" />
}
