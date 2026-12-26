# Dynamic ACP acceptance

Branch base 38c17c43. Run from the repository root with pinned dependencies and ORCA_BACKGROUND_LAUNCH=1. Use only trusted executables. Diagnostics are local, review stderr for secrets before sharing.

```sh
export ORCA_BACKGROUND_LAUNCH=1
# Linux or macOS development host
node config/scripts/native-build/posix/build-provider-exec.mjs --host-compiler
pnpm exec tsx config/scripts/custom-acp/probe.mts node config/scripts/custom-acp/adapter.mjs
pnpm exec tsx config/scripts/custom-acp/accept.mts
pnpm test src/main/acp/custom/ src/shared/agent-launch/custom-acp/ src/main/acp/session/start/acp-structured-handshake-session-open.test.ts --maxWorkers=2
pnpm tc:node && pnpm tc:cli
```

V1.1 Linux fixture passed. Probe initializes without creating a chat. Replace node and the adapter path with your executable and literal arguments. Protocol 1 reports load support. Adding 9 as the last fixture argument must fail. A node child exiting 42 with stderr reported both. Acceptance uses the production connection and registry with two processes, repeated registration, two turns, interrupted acquisition, deletion, sibling survival and session/load after re-registration. Targeted tests passed (10), node and CLI types passed. Disable preserves running chats. Removal requests shutdown and logs unconfirmed exit. Real Pi-001, Electron, remote hosts and other operating systems remain unverified.

## V2 Bot checks

```sh
export ORCA_BACKGROUND_LAUNCH=1
pnpm exec tsx config/scripts/custom-acp/bots.mjs
pnpm test src/main/acp/custom/ src/main/acp/session/start/acp-structured-handshake-session-open.test.ts src/main/external-conversations/external-conversation-bot-agent-switch.test.ts src/main/bots/avatars/bot-controller-avatar-revision.test.ts src/main/runtime/rpc/methods/bots-remote-offers.test.ts src/main/bots/connectors/bot-preamble-chat-apps.test.ts src/main/bots/sharing/bot-package-archive.test.ts --maxWorkers=2
```

Linux fixture and 33 tests passed. The CLI handler uses simulated RPC. Verify the selected model and effort, denied new records on disabled and removed IDs, original chat and model after reload, and built-in creation. The handshake fixture inspects the actual session/new fields for name, SOUL text and cwd. Without the capability the only request must be initialize. Real adapter persistence, GUI picker and end-to-end remote Bot runs remain unverified. Model/effort editing uses the CLI and native chat. Arguments and environment are per registration.

## V3 supervised Bot chats (base d5b792f0)

Use matching builds of the CLI and runtime. From the owning coordinator, use an existing Run, task and active local Bot home chat. Keep the same target and task for all operations.

```sh
pnpm exec tsx config/scripts/custom-acp/supervision.mjs
node config/scripts/custom-acp/run-supervision.mjs
orca orchestration dispatch --task "$TASK" --run "$RUN" --to "orca_session_id:$SESSION" --supervision start --json
orca orchestration dispatch --task "$TASK" --run "$RUN" --to "orca_session_id:$SESSION" --supervision status --json
# Inspect the artifact separately before accepting. Supply actual findings.
orca orchestration dispatch --task "$TASK" --run "$RUN" --to "orca_session_id:$SESSION" --supervision accept --review "$EVIDENCE" --json
```

- Expect one persisted dispatch per task, even with another connection or after reopening SQLite. The receipt binds the supervisor, chat, Bot, provider, operation, body fingerprint and journal turn. Existing databases acquire the table on first use. Existing task dependencies and decision gates still apply.
- Poll status with a fresh request. An unambiguous successful journal outcome permits review. The worker cannot complete the task. The coordinator must verify the result independently and supply evidence for accept or reject. Evidence is recorded, its truth is not machine checked. Only acceptance unlocks dependents.
- Up to four running leases, one per session, and 100 waiting tasks per database. Use pause on queued work, resume when ready. No automatic retry. Expiry after 30 minutes is checked on status or new claims. Cancel revokes the lease. Already admitted provider work may continue. Use a new task after failure.
- Linux checks cover cross-connection replay, restart, mixed custom and built-in database bindings, queue, expiry and cancellation. The CLI script calls the RPC handler in process with a simulated chat host and real SQLite worker. An executable stdio adapter checks role metadata, cwd and task text. Missing role capability must fail before session open. A successful task survives database and worker restart, repeated start and removal. Only independent acceptance releases the simulated Codex dependent. The coordinator must be a local owner bound to a nonlegacy Run. Full RPC transport, live mixed Bot execution, scheduling, Pi-001 and Electron remain unverified. Custom scheduled automation stays disabled.

### V3 verification

The first preflight passed 32 of 33 checks. Its blocking SQLite check caught synchronous supervision writes. Moved them to a dedicated worker with an existing-file connection and repeated coordinator generation checks. The focused blocking ratchets and changed-code quality now pass without baseline increases. Node and CLI type checks, both supervision scripts, the multi-turn adapter and Bot configuration scripts passed. Nine focused tests passed in four files. The original 33 checks were not repeated as a group. Desktop packaging and remote deployment remain unverified.

## V4 development plugin API (base f48f39bb)

Run `pnpm exec tsx config/scripts/custom-acp/plugins.mjs` from the checkout. This uses Orca's worker API, host call gate, service approval scope, registry and a local stdio process. The audit sink, confirmation response and plugin discovery are simulated. The desktop dialog and packaged plugin host are unverified.

A development worker with approved `agent:launch` can check `orca.host.has('acp.register')`. A visible owner confirmation showing the complete argument vector is also required for register, update, enable and probe. Cancel is the dialog default. An unavailable confirmation service cannot grant access. No panel, editor, installed release plugin, environment injection, arbitrary agent ID or full-access request is supported. Keep secrets out of arguments.

```js
const definition = {
  key: 'archivist',
  name: 'Archivist',
  command: '/absolute/path/to/trusted-adapter',
  args: [],
  permission: 'ask'
}
if (orca.host.has('acp.register')) {
  const entries = await orca.host.call('acp.list', {})
  if (!entries.some((entry) => entry.key === definition.key)) {
    await orca.host.call('acp.register', definition)
  }
}
```

- `acp.update` takes the full definition. `acp.probe`, `acp.enable`, `acp.disable` and `acp.unregister` take `{ key }`. Probe reports protocol version and role, load and resume support. It opens no conversation.
- The host derives the ID from the authenticated plugin key, development root and local key. The fixture must reject cross-owner changes, a conflicting saved ACP agent, missing capability, uninstall during consent, and an unapproved command change. Unregistering or losing consent withdraws the command and leaves Bot and chat records alone.
- Registration is in memory. After restart or removal, the worker must register again with fresh approval. The same installation and key recover the same ID. No background permission restoration or V5 rollout.

## V1 and V2 pre-push evidence

`pnpm check:changed --base=38c17c436e015498d1b2938249f27c0afcdce344 --maxWorkers=2` ran once. 46 of 48 gates passed directly, including Node, Web, CLI and Bot eval types, formatting, localization and imports. Two gates failed on the combined run. The following focused rechecks passed.

- Merged duplicate imports in bot-record-schemas.ts. Changed-code quality passed against the same base.
- Four QR cancellation cases timed out when cloud proxy routing bypassed the test fetch mock. With only the mock account hosts in the test's additional NO_PROXY and no_proxy list, all six bots-lark.test.ts tests passed. Installed the mobile lockfile and ran the selected bot-item-file-open.test.ts, five passed.

The old cloud run's 18 unidentified test files have not been individually reconciled. No full suite, real QR login, real Pi-001 or Electron validation.

### V4 verification

The development plugin script passed, including uninstall during approval and renewed approval after registration changes. The multi-turn fixture, Bot CLI script, supervision entry script and Node, Web and CLI type checks passed. Of ten selected regression files, eight passed. Electron's binary download failed in plugin-service-refresh.test.ts and plugin-agent-launch.test.ts. The focused recheck after deferring provider imports hit the same installation failure. Stopped those checks per AGENTS.md. No GUI, live Pi-001 or actual desktop consent result is claimed.

The V4 preflight against f48f39bb passed 45 of 46 gates, including all four type projects, localization, blocking checks, imports, format and quality. The aggregate unit gate selected the same two Electron failures again. No individual reruns followed. The orcad Node JavaScript build verified its launcher, workers, CLI and server bundle. Checked the built dispatch help and ran the supervision fixture with the production-built worker. A temporary Unix socket accepted a connection and returned data on this host. The 18 earlier unidentified files remain unverified.

### Local model acceptance with public Pi

Run from the repository root on Linux with Orca dependencies installed. Tested with Node 24.22.3. Only package installation needs the npm registry. Use a new temporary prefix.

```sh
export ORCA_BACKGROUND_LAUNCH=1
prefix=$(mktemp -d)
npm install --prefix "$prefix" --ignore-scripts --no-audit --no-fund pi-acp@0.0.36 @earendil-works/pi-coding-agent@1.12.0
pnpm exec tsx config/scripts/custom-acp/loopback-pi.mjs "$prefix"
node config/scripts/custom-acp/run-supervision.mjs "$prefix"
node config/scripts/custom-acp/run-supervision.mjs
```

The local server binds a random port on 127.0.0.1. It has one fake model, accepts only a dummy bearer value and never forwards requests. Both Node child processes get a temporary profile, an explicit environment and a TCP guard for the fixture port. Use only the trusted test packages. The guard is not a general sandbox. The scripts remove the temporary chat and database directories. The npm prefix remains for reuse.

- The direct HTTP checks cover missing authorization, GET /v1/models and JSON replies from /v1/chat/completions and /v1/responses. To script a new exchange, import loopbackModel from config/scripts/custom-acp/loopback-model.mjs and enqueue steps with `mock.steps.push({ read: true }, { text: 'done' }, { status: 503 }, { stall: true })`. Each valid model POST consumes one step. An empty queue returns 409. Inspect mock.calls in memory and await mock.close() in finally.
- Chat uses Orca's dynamic registry, native structured ACP handshake and first turn dispatcher with an in-memory journal sink. Subsequent prompts use the same ACP connection directly. Both streaming formats must return the random content of temporary proof.txt under the original tool call ID, preserve prior text and recover after each of 429, 503 and a two-second client timeout. Expect nine Pi requests per format.
- The second script uses CLI and RPC dispatch handlers, SQLite and a simulated host with a real adapter handshake. The pinned adapter lacks agentCapabilities._meta.orca.systemPrompt.append. Orca must reject the Archivist role before model traffic and retain the failed supervision record and reason after reopening SQLite. The last command runs the separate simulated positive role and dependency regression.

These checks exercise public pi-acp and Pi. Pi-001, a successful role-bearing task on this adapter, a live provider and the Electron UI remain unverified.
