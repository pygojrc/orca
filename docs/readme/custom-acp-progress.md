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
