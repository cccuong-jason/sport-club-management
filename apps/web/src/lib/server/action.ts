import 'server-only'
import { DomainError } from '@scm/core'
import { getDb } from './db'
import { requireClub } from './session'
import type { ClubContext, Database } from '@scm/core'

export type ActionResult = { success: boolean; message: string }

const DEFAULT_MESSAGES: Record<DomainError['code'], string> = {
  validation_failed: 'Dữ liệu chưa hợp lệ.',
  forbidden: 'Bạn không có quyền thực hiện thao tác này.',
  not_found: 'Không tìm thấy dữ liệu.',
  conflict: 'Thao tác bị trùng hoặc không còn hợp lệ.',
}

/**
 * Runs a server action body for the active club and turns domain errors into a
 * user-facing result. Unexpected errors are logged and answered generically.
 */
export async function clubAction(
  body: (db: Database, ctx: ClubContext) => Promise<unknown>,
  messages: { success: string } & Partial<Record<DomainError['code'], string>>,
): Promise<ActionResult> {
  const { ctx } = await requireClub()
  const db = await getDb()
  try {
    await body(db, ctx)
    return { success: true, message: messages.success }
  } catch (err) {
    if (err instanceof DomainError) {
      return { success: false, message: messages[err.code] ?? DEFAULT_MESSAGES[err.code] }
    }
    console.error('[action]', err)
    return { success: false, message: 'Có lỗi xảy ra, vui lòng thử lại.' }
  }
}

export function str(form: FormData, key: string): string {
  const v = form.get(key)
  return typeof v === 'string' ? v.trim() : ''
}
