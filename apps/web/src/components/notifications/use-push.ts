import { useEffect, useRef, useState } from 'react'
import { isPushOn, turnPushOff, turnPushOn } from '@/app/[locale]/(main)/notifications/push-actions'
import { readPushState, subscribe, unsubscribe, type PushState } from '@/lib/web-push'

/**
 * Push on this device: its state, and turning it on and off. It looks again when the person comes back from the
 * browser's settings. Nothing here asks for the permission before `turnOn`.
 */
export function usePush(key: string) {
  /** Null until the browser has answered. */
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const running = useRef(false)

  const look = useRef(async () => {})
  look.current = async () => {
    if (running.current) return
    const now = await readPushState(key, isPushOn).catch(() => 'off' as const)
    if (!running.current) setState(now)
  }
  useEffect(() => {
    const again = () => void look.current()
    const seen = () => document.visibilityState === 'visible' && again()
    again()
    document.addEventListener('visibilitychange', seen)
    let permission: PermissionStatus | undefined
    let gone = false
    void navigator.permissions
      ?.query({ name: 'notifications' })
      .then((p) => {
        if (gone) return
        permission = p
        p.addEventListener('change', again)
      })
      .catch(() => {})
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', seen)
      permission?.removeEventListener('change', again)
    }
  }, [])

  const run = async (task: () => Promise<PushState>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setFailed(false)
    try {
      setState(await task())
    } catch {
      setFailed(true)
    } finally {
      running.current = false
      setBusy(false)
      void look.current()
    }
  }
  return {
    state,
    busy,
    failed,
    look: () => void look.current(),
    turnOn: () => void run(() => subscribe(key, turnPushOn)),
    turnOff: () => void run(() => unsubscribe(key, turnPushOff)),
  }
}
