# Group mode guide

**English** | [简体中文](group-mode.zh-CN.md) · [Back to the README](../README.md)

This guide describes group chats in the desktop web app. The paired address selects the development computer; native members use that computer's sessions, working directories and permissions. The configured engine or Agent supplies the execution environment. Creating a group does not create or select a Docker container. Native Android support and acceptance are tracked separately.

## Create a group and assign work

1. After pairing, expand the sidebar and select `+` beside **Group chats**.
2. Name the group, add existing chats or create member sessions in group settings. Check their working directories, models and thinking levels.
3. Designate a native member as the lead. Development work also requires at least one worker other than the lead.
4. Confirm that the shared composer targets this group. Choose **Chat** for discussion, or **Assign** with **Lead assigns** to submit requirements and acceptance criteria.
5. Open the message's progress card to follow execution, delivery, lead review and revisions.

The group lead reviews the work; ordinary workers submit their deliverables. A worker's self-check or delivery does not count as final acceptance. After rejection, the affected members revise their work and return it to the lead.

External Agents can join as workers through **Group settings → Add members → External Agent**; the lead remains a native session. Connecting does not grant arbitrary code, terminal or container capabilities. Configure capabilities and resource scope using the [integration guide](../docs/EXTERNAL_AGENT_INTEGRATION.md). For a conversation with one external Agent, use [Agent chat](../src/features/agent-chat/README.md). Both linked documents are currently in Chinese.

## Open, arrange, rename and close windows

| Action | Behavior |
| --- | --- |
| Open normally | Click a group name in the sidebar. An existing window becomes active; otherwise the group replaces the current window. |
| Open concurrently | Right-click the group or select its `…` button, then choose **Open concurrently**. Existing windows stay open and the group becomes active. Reopening the same group does not duplicate it. |
| Rename | Choose **Rename** in the same menu, enter a name and save. Member and model setup is not required again. The sidebar, group header and window tab update together. |
| Group settings | Choose **Group settings** to manage members, models and the lead. |
| Close a window | Select `×` on its tab; the close button in the group header also closes the current group window. The group and history remain available in the sidebar. |

The context menu contains **Open concurrently**, **Rename** and **Group settings**. Click the group name for ordinary opening and use each window's close button to close it. The top-right exit-concurrency button has been removed.

Closing a window only changes the layout; background tasks continue. To stop a round, use **Stop** or **End round** on its task card and check the resulting task state.

## Shared composer and files

Native chat and group windows share one composer at the bottom of the desktop workspace. Selecting a window changes the sending target; text, attachments and editing state remain separate for each conversation. Check the target above the input before sending. The desktop workspace supports up to ten native chat or group windows.

Group messages support pasted images and attachments. Interpretation depends on the recipient's engine and model. Group buttons and member model controls follow the global font setting.

With a group selected, use the top-right folder button to browse the lead's working directory. Select it again to close the file area, then again to reopen it. This works with a standalone group and with mixed windows. File paths or contents added to the composer belong to the selected conversation; check the target and directory before sending.

## Workflows and blockers

Open a message's progress card to inspect its round, or select **View all tasks** for the group overview. **Workflow** and **Activity log** show members, stages, changed files, execution details and lead conclusions. The overview and stages run from left to right. Floating progress panels can be moved and resized, and closed with Escape or their close button. Wide layouts may show the panel beside the conversation instead.

| State | Meaning and next action |
| --- | --- |
| Queued or waiting | Execution has not started. Check dependencies and whether members are handling other work. |
| Awaiting confirmation | Inspect the member's approval request or question and respond to that request. |
| Delivered or awaiting review | A worker has submitted work; lead review is still required. |
| Rejected or revising | Inspect the lead's feedback and the affected worker; usually shown in orange. |
| Blocked | Open the activity log for the actual reason; usually shown in red. Resolve it before using the available retry action. |
| Outcome unconfirmed | Dispatch or execution has not been confirmed. Inspect the original task before sending another request. |
| Accepted | The corresponding review passed; usually shown in green. Build and deployment still need separate confirmation. |

The workflow opened from the overview primarily shows active tasks. To inspect a completed task, open that round's progress card in the conversation history.

## Completed work with no visible page change

Confirm these results separately when delivering a change:

1. **Code:** changes exist in the target project, including any required merge from an isolated workspace.
2. **Build:** the updated frontend or program has produced new output.
3. **Running service:** the service at the actual URL serves that output, and its process has loaded any backend changes.
4. **Page acceptance:** the requested behavior works at that address.

A completed, accepted or merged group task does not by itself confirm that build and deployment happened. Refreshing a page does not compile source code.

Run this command from the pnpm workspace root containing `devwisp`:

```sh
pnpm --filter devwisp build
```

It generates frontend output without restarting the backend. For a manually managed local service, wait for active tasks to finish and stop the existing instance of that service before building and starting it with:

```sh
pnpm --filter devwisp start
```

For systemd or another service manager, update the correct instance using its installed configuration. Refresh after a frontend update; backend changes require restarting the corresponding process. With remote access, also check the domain, proxy and target computer. Include the build command, service address and page acceptance criteria in the task, and confirm each item at delivery.
