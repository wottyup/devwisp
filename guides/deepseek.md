# DeepSeek Harness

**English** | [简体中文](deepseek.zh-CN.md)

Use the official Harness runtime with DeepSeek or a compatible third-party API
in individual, concurrent and team chats.

## Setup

Complete the [first-time setup](../README.md#first-time-setup) to install the
server dependencies, including Harness. To update them from the project directory:

```bash
.venv/bin/python -m pip install -r server/requirements.txt
```

On Windows, use `.venv\Scripts\python` instead.

1. Open **Settings → DeepSeek API** and add a named provider profile.
2. Select the protocol and enter the API base URL, API key and provider model IDs.
3. Click **Save and apply**, then create a **DeepSeek Harness** conversation.

Supported protocols are **OpenAI Responses**, **Anthropic Messages** and
**OpenAI Chat Completions**. Use the provider's base URL, optionally ending in
`/v1`, without `/responses`, `/messages` or `/chat/completions`.

**Test connection** tests each model in the current form without saving changes.
These are small real API requests and may incur a charge. An empty key field
keeps the selected profile's saved key. Keys remain in the backend configuration;
the backend also accepts `DEEPSEEK_API_KEY` and `DEEPSEEK_BASE_URL`.

## Models and agents

Save multiple provider profiles and add multiple models to each profile. Set a
default model for new chats, then switch models from the chat selector as needed.
**Save configuration** only stores edits; **Save and apply** switches the active
provider from the next turn. Individual and team chats use the applied model list.

Before a new chat's first message, choose **Standard**, **PTC**, **Minimal** or
**Creator** in the **Agent** menu. The agent stays fixed for that conversation;
start a new chat to change it. Minimal does not offer plan mode.

## Permissions and remote tools

Choose permissions in the composer. Plan mode keeps inspection read-only until
you approve the plan. Other approval settings determine which operations need
confirmation; they do not make every operation prompt.

Add servers under **Settings → SSH MCP** to make them available on the next turn,
with their own permissions and approval policies. **Terminal → Hand over to AI**
grants access to the connected terminal until you revoke it. Harness backend
plugins can be loaded, but their management panels are not embedded in Dev Wisp.

## Troubleshooting

For connection errors, check the selected protocol, base URL, model ID and key.
If a newly added model is missing, apply its provider profile and reopen the model
selector. Conversation history survives service restarts; the Harness process's
internal shell state does not.

On Linux x64 hosts without AVX, a startup error in the Harness `flock` extension
may require this compatibility repair:

```bash
.venv/bin/python scripts/repair-harness-flock.py
```

The repair requires a C compiler and Node.js headers.

[Back to the overview](../README.md)
