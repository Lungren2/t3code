<p align="center">
  <img src="./assets/cove.svg" width="80" height="80" alt="" />
</p>

# Cove

Cove is a Windows desktop app for working with coding agents across projects. Talk through a decision in a group, open a member’s thread to inspect the work, and come back to the conversation without losing your place.

**[Download Cove for Windows (x64)](https://github.com/Lungren2/t3code/releases/latest)** · [Group chat guide](./docs/user/thread-sidebar.md#thread-groups-beta) · [Usage and pacing](./docs/user/usage.md)

Cove is an **unofficial fork** of [T3 Code](https://github.com/pingdotgg/t3code). It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

## Start a group

1. Enable **Settings → Labs → Thread groups** on the machine running your agents.
2. Choose **Add to group** from a thread’s sidebar menu. Threads from different projects can share a group.
3. Type `/member` and describe what you want the new member to own. The group sees that introduction. For a private opening message, choose **New thread in group** instead.

## Work together

- **Choose who responds.** Mention a member, reply directly, or use `@all`. Pin one member to pick up unaddressed messages when idle. Reactions don’t start turns.
- **Share the details.** Paste a screenshot, send a voice note with a transcript, or save a response to an inbox. Click a sender’s name to open their thread.
- **Set the group’s reasoning.** Put `/set-reasoning:high` before a request to change the effort for current members before they receive it. The setting persists until you change it. Use `/set-reasoning:default` to restore model defaults.
- **Inspect a turn.** Questions, approvals and answers stay in chat. Open **Thread details → Activity** for commands and changes, or choose **Explain turn** for a written account of a completed turn.
- **Edit alongside the conversation.** Switch to **Code** to browse projects in the sidebar and open files in the top bar. Search filters file names. Choose **Replace** to search contents, review matches and confirm changes across the current workspace. Edits save automatically.
- **Catch up on your terms.** Cove opens in Chat. Choose **Briefing** from the command palette for a recap. Generated briefings and turn explanations can use model credits.

## Windows desktop

Cove bundles its Codex runtime and uses a separate desktop profile. To update an existing installation, including Codex Dev Desktop, choose **Settings → About → Check for Updates**. Finish active turns before restarting.

Desktop telemetry is disabled. Local usage and pacing remain available. [Edge and Chrome access](./docs/user/providers-codex.md#edge-and-chrome-extensions-on-windows) is opt-in for trusted threads.

## Credits and license

Thanks to T3 Tools, Inc. and the [upstream contributors](https://github.com/pingdotgg/t3code/graphs/contributors) for the original application.

Original source code © 2026 T3 Tools Inc. The [MIT License](./LICENSE) covers the source code, not upstream trademarks or branding. See the [trademark policy](./TRADEMARK.md).
