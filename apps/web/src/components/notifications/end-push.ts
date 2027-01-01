import { turnPushOff } from '@/app/[locale]/(main)/notifications/push-actions'
import { endSubscription } from '@/lib/web-push'

/**
 * Before every sign-out (ADR 0088): this browser gets no more push for the person who leaves it. While the
 * session is still there, because the server needs it. It never fails and never takes long.
 */
export const endPush = () => endSubscription(turnPushOff)
