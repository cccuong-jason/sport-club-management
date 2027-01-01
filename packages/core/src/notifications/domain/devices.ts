import type { DevicePlatform } from '@scm/contract'

/** Platforms a push can be sent to. iOS devices are kept until there is an APNs account (ADR 0082). */
export const PUSH_PLATFORMS: readonly DevicePlatform[] = ['android']

/** A person's most recently used devices; registering one more forgets the one unused longest. */
export const MAX_DEVICES_PER_USER = 10

/** The app registers at every start: a device silent for this long is not used any more. */
export const DEVICE_IDLE_DAYS = 60

/** Devices last seen before this instant are deleted. */
export const deviceIdleCutoff = (now: Date): Date =>
  new Date(now.getTime() - DEVICE_IDLE_DAYS * 86_400_000)
