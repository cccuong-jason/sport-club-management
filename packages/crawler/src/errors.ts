/**
 * A failure with a stable code. Retryable failures are thrown back to the job
 * queue (retry with backoff); the others end the job and are counted on the
 * run under their code.
 */
export class CrawlError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'CrawlError'
  }
}

export const isCrawlError = (e: unknown): e is CrawlError => e instanceof CrawlError
