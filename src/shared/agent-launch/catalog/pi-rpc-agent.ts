/** Native Pi commands share a wire protocol, never a provider handle or account. */
export type PiRpcAgent = 'pi' | 'pi-001'
export function isPiRpcAgent(agent: unknown): agent is PiRpcAgent {
  return agent === 'pi' || agent === 'pi-001'
}
