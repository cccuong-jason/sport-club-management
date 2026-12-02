import { clerkMiddleware } from '@clerk/nextjs/server'
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server'
import createMiddleware from 'next-intl/middleware'
import { isClerkConfigured } from '@/lib/clerk-env'
import { routing } from './i18n/routing'

const intlMiddleware = createMiddleware(routing)

/** API routes and uploaded files are not localized. */
const isUnlocalized = (req: NextRequest) =>
  req.nextUrl.pathname.startsWith('/api/') || req.nextUrl.pathname.startsWith('/files/')

const clerkIntlMiddleware = clerkMiddleware(async (_auth, req) =>
  isUnlocalized(req) ? NextResponse.next() : intlMiddleware(req),
)

export default function middleware(req: NextRequest, event: NextFetchEvent) {
  if (!isClerkConfigured()) {
    return isUnlocalized(req) ? NextResponse.next() : intlMiddleware(req)
  }
  return clerkIntlMiddleware(req, event)
}

export const config = {
  matcher: [
    // Next.js internals and static files
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
    '/(vi|en)/:path*',
  ],
}
