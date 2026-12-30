import { clerkMiddleware } from '@clerk/nextjs/server'
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server'
import createMiddleware from 'next-intl/middleware'
import { isClerkConfigured } from '@/lib/clerk-env'
import { isUnlocalizedPath } from '@/lib/unlocalized'
import { routing } from './i18n/routing'

const intlMiddleware = createMiddleware(routing)

const isUnlocalized = (req: NextRequest) => isUnlocalizedPath(req.nextUrl.pathname)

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
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|avif|mp4|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|wasm|tflite)).*)',
    '/(api|trpc)(.*)',
    '/(vi|en)/:path*',
  ],
}
