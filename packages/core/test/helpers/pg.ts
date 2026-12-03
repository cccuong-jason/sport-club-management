/** SQLSTATE of a failed query (drizzle wraps the driver error in `cause`), or null on success. */
export async function pgErrorCode(p: PromiseLike<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    for (
      let cur: unknown = e;
      cur && typeof cur === 'object';
      cur = (cur as { cause?: unknown }).cause
    ) {
      const code = (cur as { code?: unknown }).code
      if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code
    }
    throw e
  }
}

/** insufficient_privilege: no grant. */
export const NO_PRIVILEGE = '42501'
