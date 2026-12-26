import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
const dir = await mkdtemp(join(process.cwd(), '.supervision-'))
try {
  await build({
    entryPoints: [
      'src/main/worker-thread-child-process/worker-thread-child-process-entry.ts',
      'src/main/runtime/orchestration/db/reader-worker/orchestration-supervision-entry.ts',
      'config/scripts/custom-acp/supervision-entry.mjs'
    ],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    entryNames: '[name]',
    outdir: dir
  })
  execFileSync(process.execPath, [join(dir, 'supervision-entry.js'), ...process.argv.slice(2)], {
    stdio: 'inherit'
  })
} finally {
  await rm(dir, { recursive: true, force: true })
}
