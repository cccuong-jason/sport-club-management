import 'server-only'
import { join } from 'node:path'
import { storageFromEnv, type Storage } from '@scm/core'

let storage: Storage | undefined

/** R2 when configured, else local disk under <repo>/.data/uploads (served at /files). */
export function getStorage(): Storage {
  storage ??= storageFromEnv(
    process.env,
    process.env.LOCAL_UPLOADS_DIR ?? join(process.cwd(), '..', '..', '.data', 'uploads'),
  )
  return storage
}

export function fileUrl(key: string | null | undefined): string | null {
  return key ? getStorage().url(key) : null
}
