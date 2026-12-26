import { PLUGIN_ACP_API } from '../../../../shared/plugins/workers/plugin-host-api-acp'
import { bind } from './plugin-host-method-bind'

// Keep native chat providers out of the common plugin worker and relay startup path.
async function registrations() {
  return (await import('./plugin-host-acp-registrations')).pluginAcp
}
export const PLUGIN_ACP_HANDLERS = {
  'acp.register': bind(PLUGIN_ACP_API['acp.register'], async (def, ctx) =>
    (await registrations()).define(ctx, def, 'register')
  ),
  'acp.update': bind(PLUGIN_ACP_API['acp.update'], async (def, ctx) =>
    (await registrations()).define(ctx, def, 'update')
  ),
  'acp.list': bind(PLUGIN_ACP_API['acp.list'], async (_, ctx) => (await registrations()).list(ctx)),
  'acp.disable': bind(PLUGIN_ACP_API['acp.disable'], async ({ key }, ctx) =>
    (await registrations()).withdraw(ctx, key, false)
  ),
  'acp.unregister': bind(PLUGIN_ACP_API['acp.unregister'], async ({ key }, ctx) =>
    (await registrations()).withdraw(ctx, key, true)
  ),
  'acp.enable': bind(PLUGIN_ACP_API['acp.enable'], async ({ key }, ctx) =>
    (await registrations()).enable(ctx, key)
  ),
  'acp.probe': bind(PLUGIN_ACP_API['acp.probe'], async ({ key }, ctx) =>
    (await registrations()).probe(ctx, key)
  )
}
