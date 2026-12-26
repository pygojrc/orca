import { mkdir, writeFile, copyFile } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { model, fakeKey } from './loopback-model.mjs'
export async function loopbackProfile(home, root, api, mock, id) {
  const modules = resolve(root, 'node_modules')
  const config = join(home, '.pi', 'agent')
  const env = {
    PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: home,
    TMPDIR: home,
    PI_CODING_AGENT_DIR: config,
    PI_SKIP_VERSION_CHECK: '1',
    PI_OFFLINE: '1',
    PI_ACP_PI_COMMAND: join(modules, '.bin/pi'),
    ORCA_TEST_PORT: String(mock.port),
    NODE_OPTIONS: `--require=${join(home, 'guard.cjs')}`
  }
  const profile = {
    id,
    name: 'Local Pi',
    command: process.execPath,
    args: [join(modules, 'pi-acp/dist/index.js')],
    env
  }
  await mkdir(config, { recursive: true })
  await copyFile(resolve('config/scripts/custom-acp/loopback-only.cjs'), join(home, 'guard.cjs'))
  await writeFile(
    join(config, 'settings.json'),
    JSON.stringify({
      defaultProvider: 'fixture',
      defaultModel: model,
      quietStartup: true,
      retry: { enabled: false, provider: { maxRetries: 0, timeoutMs: 2000 } }
    })
  )
  await writeFile(
    join(config, 'models.json'),
    JSON.stringify({
      providers: {
        fixture: { baseUrl: mock.baseUrl, api, apiKey: fakeKey, models: [{ id: model }] }
      }
    })
  )
  return profile
}
