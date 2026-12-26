# Pi-001 in Orca

Built from pygojrc/orca main at `6cf552bcb3a410ea5a5e77861082f262902b6dbd`. The only reused assets from the ACP experiment are the local HTTP fixture and its Node TCP guard.

## Setup

1. Install a trusted Pi-compatible CLI on the execution host. Orca looks for `pi` and `pi-001` separately. In Settings → Agents, expand Pi-001 and set Command to its executable with any fixed arguments, for example `/opt/pi-001/bin/pi-001 --no-skills`. For a second profile of stock Pi, use the absolute path of that Pi binary. Leave mode, session and role flags to Orca.
2. Configure the new profile separately. Native chat pins `~/.pi-001/agent` by default. Set `PI_001_CODING_AGENT_DIR` in Pi-001's launch environment to select another absolute directory. The child receives this as `PI_CODING_AGENT_DIR`. Stock Pi keeps its own configuration. Explicitly pointing both at one directory shares its data.
3. Refresh agent detection and select **Pi-001** in New Chat or New Bot. Disabling it leaves Pi available. The two entries share the Pi RPC implementation, model and effort syntax, and dialog requirements. Resume handles carry the selected agent ID and an absolute session file. Terminal resume uses the corresponding command. The vault's stock Pi transcript scanner remains scoped to Pi.

## Local acceptance

From the repository root with Orca dependencies installed on Linux, run `config/scripts/native-pi/check.sh`. The script installs public `@earendil-works/pi-coding-agent@1.12.0` into a temporary prefix. To avoid downloading packages, pass an existing trusted npm prefix containing `node_modules/.bin/pi` as the first argument. Tested with Node 24.22.3.

The harness exercises both menu entries with the same public binary and an additional argument for the alias. It uses the production runtime registry, model probe, Bot preamble builder, native adapter and JSON-lines processes. A temporary record file and in-memory journal sink stand in for the desktop store. A scripted HTTP server listens on a random loopback port with one fake model and an invalid bearer placeholder. The child gets an empty starting environment with a temporary home and a Node TCP guard. Use trusted binaries only. This guard cannot sandbox arbitrary native applications.

For each entry and each of Chat Completions and Responses, check ordinary chat and a role Bot. Verify the system field, tool result and call ID, following turn, duplicate acquisition refusal, process replacement and exact session-file recovery. Ordinary chat also injects HTTP 503 and checks a failure followed by a successful turn. A second acquisition is distinct from replaying an identical user submission.

Real Pi-001 needs compatible version output, Pi RPC mode with agent_settled (Pi 0.84+), file-based --append-system-prompt and --session, and PI_CODING_AGENT_DIR support. To qualify it, use a trusted installation in an isolated environment, configure only the Pi-001 command in the harness to point to it, keep the stock Pi control, and repeat the same assertions. For a native binary enforce loopback-only networking at the OS boundary. No Pi-001 binary, live model, Electron UI or remote/WSL launch was exercised here.
