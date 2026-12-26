import type { CustomAcpAgent } from '../../../shared/agent-launch/custom-acp/custom-acp-agent'
import { onPluginRemoved } from '../installation/plugin-removal-events'

export type PluginAcpRegistration = {
  owner: string
  root: string
  key: string
  agent: CustomAcpAgent
  enabled: boolean
  assertActive: () => void
  release: () => void
}

/** Commands live only as long as the approval that admitted them. No executable is persisted. */
export class PluginAcpLifetime {
  readonly rows = new Map<string, PluginAcpRegistration>()
  private readonly unsubscribe = onPluginRemoved((owner) => this.prune(owner))
  private closed = false
  private readonly pending = new Set<{ owner: string; assertActive: () => void }>()

  async duringConsent<T>(
    owner: string,
    assertActive: () => void,
    ask: () => Promise<T>
  ): Promise<T> {
    const ticket = { owner, assertActive }
    this.pending.add(ticket)
    try {
      const answer = await ask()
      if (!this.pending.has(ticket)) {
        throw new Error('ACP authorization expired during confirmation')
      }
      return answer
    } finally {
      this.pending.delete(ticket)
    }
  }

  prune(removed?: string) {
    for (const ticket of this.pending) {
      if (this.closed || ticket.owner === removed) {
        this.pending.delete(ticket)
        continue
      }
      try {
        ticket.assertActive()
      } catch {
        this.pending.delete(ticket)
      }
    }
    for (const [id, row] of this.rows) {
      if (!this.closed && row.owner !== removed) {
        try {
          row.assertActive()
          continue
        } catch {
          /* Approval lost during refresh. */
        }
      }
      this.rows.delete(id)
      row.release()
    }
  }
  assertOpen() {
    if (this.closed) {
      throw new Error('Plugin service closed')
    }
  }
  dispose() {
    this.closed = true
    this.unsubscribe()
    this.prune()
  }
}
