# Antigravity (Web Preview)

Install the official Linux CLI with the installer at
https://antigravity.google/cli/install.sh. Dev Wisp discovers `agy` on `PATH`
or in `~/.local/bin`; set `DEVWISP_ANTIGRAVITY_COMMAND` for another executable.
Open **Settings → Antigravity → Open login terminal** to run `agy acp --login`.
Complete Google authorization in your browser, paste the returned code into the
terminal, then click **Check connection**. Credentials stay in the official
CLI's local store. Do not paste credentials into a chat.

Choose **Settings → Antigravity → View quota** to see the account plan and
remaining/used five-hour and weekly allowance by model group, with local reset
times and a manual refresh. The backend reads the official CLI's saved login
and queries the official quota service; credentials stay on the host. Missing
values remain unknown, and a failed refresh marks the last successful result
as stale. Account allowance percentages are separate from chat-token counts.

The fourth chat mode uses the official ACP interface for native sessions,
streaming replies, account-provided model/thinking selectors, thinking and plan
states, command/tool activity, web permission decisions, attachments, live file
changes and cancellation. Interactive questions use the shared single-choice,
multiple-choice and free-text form; submitted answers appear as user messages,
and pending questions recover after reconnecting. Questions are provided through
a standard MCP tool configured in the native ACP session.
Replies default to short natural paragraphs explaining the result and its effect,
with headings or lists used only when helpful. Implementation details stay
together when useful. Ask for exact file names,
code or a detailed technical explanation whenever you need them. These are
model reply preferences; existing messages retain their original content.
This preview supports individual and concurrent chats. Model, thinking and
permission choices are saved per conversation; existing sessions retain their
native history and original workspace.
In-turn steering, Dev Wisp SSH/terminal tools and plugin management are not
integrated. Native Antigravity permissions and installed native tools still
apply. Each web decision grants one native operation. Remembered approval types
remain separate for each engine and can be revoked in Dev Wisp; question answers
never grant tool permissions.
When the CLI returns native prompt-token counts, Dev Wisp records them at the
end of each turn in the shared chat, daily and total usage statistics, with
cache and thinking breakdowns. Streaming speed is measured separately. Context
occupancy and account allowance are not added as consumption. Missing token
measurements remain unknown; earlier unrecorded turns are not backfilled.

Some QEMU CPU configurations omit `pclmul`, which the current official Linux
CLI requires. If the CLI reports this error, enable host CPU passthrough in
your virtual-machine configuration before logging in. Dev Wisp displays this
startup error instead of reporting the CLI as ready.

[Back to the overview](../README.md)
