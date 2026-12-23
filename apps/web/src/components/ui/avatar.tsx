'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'

/*
 * A picture over its fallback (initials). The fallback is always there, so nothing flashes while
 * the picture loads; a picture that fails is hidden.
 */

const Avatar = ({ className, ...props }: React.ComponentPropsWithoutRef<'span'>) => (
  <span
    className={cn('relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full', className)}
    {...props}
  />
)

const AvatarImage = ({ src, alt = '', className, ...props }: React.ComponentProps<'img'>) => {
  const [failed, setFailed] = React.useState<typeof src>()
  // An image that failed before hydration never fires `error` again.
  const check = React.useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth === 0) setFailed(img.getAttribute('src') ?? undefined)
  }, [])
  if (!src || failed === src) return null
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small and already sized by its host
    <img
      ref={check}
      src={src}
      alt={alt}
      onError={() => setFailed(src)}
      className={cn('absolute inset-0 aspect-square h-full w-full object-cover', className)}
      {...props}
    />
  )
}

const AvatarFallback = ({ className, ...props }: React.ComponentPropsWithoutRef<'span'>) => (
  <span
    className={cn(
      'flex h-full w-full items-center justify-center rounded-full bg-muted',
      className,
    )}
    {...props}
  />
)

export { Avatar, AvatarImage, AvatarFallback }
