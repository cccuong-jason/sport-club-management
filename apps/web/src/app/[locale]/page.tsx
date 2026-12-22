import { auth } from '@clerk/nextjs/server'
import { LandingHeader } from '@/components/landing/LandingHeader'
import { HeroSection } from '@/components/landing/HeroSection'
import { HowItWorksSection } from '@/components/landing/HowItWorksSection'
import { CapabilitiesSection } from '@/components/landing/CapabilitiesSection'
import { FeaturesDeepDive } from '@/components/landing/FeaturesDeepDive'
import { FinalCta } from '@/components/landing/FinalCta'
import { Footer } from '@/components/landing/Footer'

import { redirect } from 'next/navigation'
import { isClerkConfigured } from '@/lib/clerk-env'

export default async function Home() {
  const clerkConfigured = isClerkConfigured()
  const { userId } = clerkConfigured ? await auth() : { userId: null }

  if (userId) {
    redirect('/home')
  }

  return (
    <main className="landing bg-zinc-950 text-white flex flex-col min-h-screen">
      <LandingHeader userId={userId} />
      <HeroSection userId={userId} />
      <HowItWorksSection />
      <CapabilitiesSection />
      <FeaturesDeepDive />
      <FinalCta userId={userId} />
      <Footer />
    </main>
  )
}
