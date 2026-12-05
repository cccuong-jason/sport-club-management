import { spawn } from 'node:child_process'
import { DumpError, type ToolRunner } from './dump'

/**
 * Runs pg_dump / pg_restore from PATH (or PG_DUMP / PG_RESTORE). The tool must be at least the
 * server's major version. Output goes to stderr of this process; the child's environment adds
 * PGPASSWORD only, so the password never appears in a process list.
 */
export const spawnTool: ToolRunner = (tool, args, env) =>
  new Promise((resolve, reject) => {
    const bin = (tool === 'pg_dump' ? process.env.PG_DUMP : process.env.PG_RESTORE) || tool
    const child = spawn(bin, args, {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    child.on('error', (e) => reject(new DumpError('tool_failed', `${tool}: ${e.message}`)))
    child.on('exit', (code, signal) => {
      if (code === 0) resolve()
      else reject(new DumpError('tool_failed', `${tool} exited with ${code ?? signal}`))
    })
  })
