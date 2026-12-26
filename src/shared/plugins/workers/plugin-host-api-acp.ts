import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

// Proposed methods never enter the frozen SDK or a panel's method list.
const policy = {
  since: 0,
  proposed: true,
  mutation: true,
  scope: 'plugin-private',
  surfaces: WORKER_ONLY,
  capability: 'agent:launch'
} as const
const key = () => z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
const target = lazyZodSchema(() => z.strictObject({ key: key() }))
const definition = lazyZodSchema(() =>
  z.strictObject({
    key: key(),
    name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,39}$/),
    command: z
      .string()
      .min(1)
      .max(240)
      .regex(/^[ -~]+$/),
    args: z
      .array(
        z
          .string()
          .max(160)
          .regex(/^[ -~]*$/)
      )
      .max(12),
    permission: z.literal('ask')
  })
)
const item = () =>
  z.strictObject({ key: key(), id: z.string(), name: z.string(), enabled: z.boolean() })
const result = lazyZodSchema(item)
export const PLUGIN_ACP_API = {
  'acp.register': spec({
    ...policy,
    summary: 'Ask to register a local ACP executable.',
    params: definition,
    result
  }),
  'acp.update': spec({
    ...policy,
    summary: 'Ask to replace an owned ACP definition.',
    params: definition,
    result
  }),
  'acp.list': spec({
    ...policy,
    mutation: false,
    summary: 'List this installation’s ACP registrations.',
    params: lazyZodSchema(() => z.strictObject({})),
    result: lazyZodSchema(() => z.array(item()))
  }),
  'acp.enable': spec({
    ...policy,
    summary: 'Ask to restore an owned ACP executable.',
    params: target,
    result
  }),
  'acp.disable': spec({
    ...policy,
    summary: 'Withdraw an owned ACP executable.',
    params: target,
    result
  }),
  'acp.unregister': spec({
    ...policy,
    summary: 'Forget an owned ACP registration.',
    params: target,
    result
  }),
  'acp.probe': spec({
    ...policy,
    summary: 'Ask to initialize an enabled ACP agent.',
    params: target,
    result: lazyZodSchema(() =>
      z.strictObject({
        protocolVersion: z.number(),
        role: z.boolean(),
        load: z.boolean(),
        resume: z.boolean()
      })
    )
  })
}
