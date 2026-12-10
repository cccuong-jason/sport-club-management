import { z } from 'zod'
import { JobName } from '@scm/contract'
import { isFiveFieldCron, OPS_JOBS } from './jobs'

/*
 * Scheduler crons (ADR 0031) as the config-store module `scheduler` (ADR 0044): one five-field
 * cron per job, in Asia/Ho_Chi_Minh. JOB_CRONS in the worker's environment still wins.
 */

const cron = z
  .string()
  .max(100)
  .refine((c) => isFiveFieldCron(c.trim()) && c === c.trim(), {
    params: { rule: 'five_field_cron' },
  })

export const SchedulerConfigSchema = z.strictObject({ crons: z.record(JobName, cron) })
export type SchedulerConfig = z.infer<typeof SchedulerConfigSchema>

export const DEFAULT_SCHEDULER_CONFIG: SchedulerConfig = {
  crons: Object.fromEntries(
    JobName.options.map((name) => [name, OPS_JOBS[name].cron]),
  ) as SchedulerConfig['crons'],
}
