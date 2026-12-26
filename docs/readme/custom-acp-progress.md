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

## Later stages

V3 pending. Keep custom scheduled runs blocked until the execution host and automation store support dynamic chat IDs. Exercise durable task IDs, dependency cycle rejection, exclusive dispatch, bounded retries, independent acceptance and restart reconciliation through the existing orchestration worker and automation paths. V4 pending. Require plugin ownership, revocation and renewed authorization when the command changes.

## Pre-push evidence

`pnpm check:changed --base=38c17c436e015498d1b2938249f27c0afcdce344 --maxWorkers=2` ran once. 46 of 48 gates passed directly, including Node, Web, CLI and Bot eval types, formatting, localization and imports. Two gates failed on the combined run. The following focused rechecks passed.

- Merged duplicate imports in bot-record-schemas.ts. Changed-code quality passed against the same base.
- Four QR cancellation cases timed out when cloud proxy routing bypassed the test fetch mock. With only the mock account hosts in the test's additional NO_PROXY and no_proxy list, all six bots-lark.test.ts tests passed. Installed the mobile lockfile and ran the selected bot-item-file-open.test.ts, five passed.

The old cloud run's 18 unidentified test files have not been individually reconciled. No full suite, real QR login, real Pi-001 or Electron validation.
