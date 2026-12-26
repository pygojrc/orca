# Custom ACP agents in desktop Chat

Use **Settings → Agents → Custom ACP agents → Local ACP command**. Add a trusted program that implements the Agent Client Protocol over standard input and output. A terminal program that only implements Pi RPC needs an ACP adapter. Choose an adapter that actually runs the modified Pi installation.

| Field                     | Example for a local adapter                        |
| ------------------------- | -------------------------------------------------- |
| Display name              | Pi-001                                             |
| Command                   | /opt/pi-001/bin/pi-acp                             |
| Arguments                 | Leave empty for an adapter that starts in ACP mode |
| Environment               | Set the adapter's profile directory if needed      |
| Permissions for new chats | Ask                                                |

Use the actual path on the execution host. For a program launched with a subcommand, enter only the executable in Command and put each argument on a separate row. Orca passes arguments literally. A shell does not expand variables or quotes. Settings store environment values. Keep credentials in the agent's credential store.

Save, then select Pi-001 in the workspace **+** menu. Refresh in the edit form requests the model list and can create a session in the agent's history. If the agent does not report models, enter a model ID manually. Repeat for Pi-002. Use separate profile directories if the adapters must keep independent histories or accounts.

Up to 32 entries share the host's settings. Each entry has a stable ID across renames. Editing a command affects subsequent launches. Disabling hides the agent from new chat menus while existing sessions can continue. Removing an entry unregisters it. Recreating it with the same display name generates a new ID, so disable instead of removing if you need to reopen earlier chats. Resume depends on the agent's ACP capabilities.

Only run trusted executables. Ask controls permission requests the agent sends to Orca. It cannot isolate a local process or prevent actions it takes without asking. These entries are chat-only. They do not register terminal commands.

## Bots

Pick an enabled adapter by name in New Bot. Each bot keeps its own folder, SOUL.md, memory and saved model/options. Configure separate adapter entries for different executable arguments or environment profiles. The adapter runs in the bot home. Use the saved agent ID with the CLI, for example `orca bot set --bot Archivist --agent custom-acp-one --model model-b --effort high`. Substitute an ID registered on the bot host and choices that its catalog offers.

The adapter must advertise `agentCapabilities._meta.orca.systemPrompt.append: true` in initialize. Orca supplies the role in `session/new` under `_meta.orca.systemPrompt.append`. Missing support stops startup before session creation. A resumed adapter must preserve the original role. Orca checks the capability again and avoids appending the same instructions twice. Disable or removal preserves saved bot IDs and history. Restore the original registration ID to reopen old chats. Scheduled automations targeting custom agents are unavailable.

The extension and picker design follow [the upstream proposal #58166](https://github.com/stablyai/orca/pull/58166) with mandatory role negotiation.

Adapted from [sundy-li's Orca contribution #49643](https://github.com/stablyai/orca/pull/49643) at commit 377e6164637a9288d38463d8542b531d70d114b3 under the repository's MIT license.
