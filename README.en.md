# ChatGPT Session Workbench

[中文](README.md)

ChatGPT Session Workbench is a Microsoft Edge sidebar for managing ChatGPT and local Codex sessions in one place. Organize saved sessions into separate workspaces for different tasks, and follow their responses and approval requests through status indicators.

Stable release: **0.4.74** · [Download](https://github.com/yuumiqwq/chatgpt-session-workbench/releases/latest)

Preview release: **0.4.75** · [Download preview](https://github.com/yuumiqwq/chatgpt-session-workbench/releases/tag/v0.4.75-rc.1), for testing approval and response completion notifications; not yet submitted to the store.

## Save and organize sessions

Save sessions that need ongoing attention and organize them by category or project. You can also create separate collections and switch between them manually. Customize the display name of a saved session without changing its original title.

Search your saved sessions and click one to return to the conversation. If a ChatGPT session is already open in a browser tab, the workbench switches directly to it.

## Add Codex sessions

The Codex link field accepts deep links and lets you search for local sessions by name. Up to seven matching sessions are displayed initially; scroll down to load more. Selecting a session fills in its link automatically.

Leave the name field blank to use the original session title, or enter a custom name for the workbench.

## Edit session links

Change the link of a saved session directly in its details without removing and adding it again. For example, replace a ChatGPT link with a Codex deep link while preserving the saved name, category, and project.

## Response and approval notifications

A red `!` indicates that a response is complete, while a green `?` indicates that approval is pending. These indicators help you keep track of what requires your attention when working across multiple sessions. Saved ChatGPT sessions can be checked automatically whether their tabs are open or closed, including sessions where additional messages are sent during execution.

## Backup and restore

Export your saved sessions as a backup or import an existing backup. Removed sessions can be viewed and restored from the Removed section.

## Daily statistics and Dots

Daily statistics show the number of messages and characters to help you understand your usage. If your account supports Dots, you can enable the Dots entry and view unread indicators.

For information about data handling, see the [privacy policy](docs/privacy-policy.md).
