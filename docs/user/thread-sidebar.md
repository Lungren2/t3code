# Working with threads

## Start a thread

Choose **New thread** and a project. On web or desktop, Shift-click to use the current project. Mobile reuses the last project unless you turn off **Settings → General → Use last project**.

Threads in one checkout share files and a branch. Choose **New worktree** for isolation, or **New thread in this worktree** in the branch toolbar to share one. On web and desktop, Shift-click several models in a new Git thread to give each the same prompt in its own worktree.

Press `Cmd/Ctrl+Enter` to send and open another draft or, from an idle thread, advance to the next thread. Add Shift if that's already your send shortcut.

### Start without a project

Pick **No project** (`mod+alt+n` on web or desktop). **Turn into project** keeps the scratch folder in place. Use [Git actions](./source-control.md#show-git-actions) → **Initialize Git** for version control. Deleting the thread leaves its folder under `~/.t3/scratch`. Scratch threads aren't available inside a Git-managed T3 data directory.

## Move or repair a thread

Choose **Move to project…** on an idle thread. The conversation, its side chats and [subagents](./subagents.md), and its link follow you. Files stay behind. A side chat or subagent that is still working, or a subagent with its own worktree, blocks the move. [Moving between machines](./remote-access.md#continue-a-thread-on-another-machine) can transfer files too.

For a missing workspace, restore it and choose **Check again**, **Choose folder** for a worktree, or **Continue without project** for an empty folder. **Change project folder** affects every thread using that project folder.

## Find and organize work

- Search by title, branch, PR, project or message with `Cmd/Ctrl+K` or mobile thread search. Quote an exact phrase. Missing results? On web or desktop check **Projects → All environments** beside Search. Drag the left window edge to restore a hidden sidebar.
- **Copy reference** prefers the PR. Use **Copy link** (**Copy thread** on mobile) for the conversation or **Copy other → Thread ID** for scripts.
- Pin or drag threads to reorder them. On mobile use **Arrange threads**. **Settings → General → Working section** moves busy threads out of Active until they finish or need you. **Boring sidebar (group by project)** disables this and manual thread ordering.

### Thread groups (beta)

Enable **Settings → Labs → Thread groups** on each machine. From the thread menu choose **Add to group**, **Move to group** or **Remove from group** (long-press → **More** on mobile). Use the group menu to start a thread, edit or ungroup. Reopen a settled member to find a fully settled group. Joining an entirely snoozed group can snooze the new member too.

A group post can include a diagram, a Markdown preview, or an explicitly shared plan or HTML visualization. A member can attach its own completed plan or HTML render to a caption using `shareItemId` on a group post. Sharing the result does not give the room control of the originating thread. HTML visualizations reference the original attachment, so deleting the source can make the visualization unavailable. Live MCP apps stay in their thread.

On web and desktop, groups start collapsed. Click a group to open its conversation and show its threads. Opening another group collapses the others unless you hold Shift while clicking. Click an expanded heading again to collapse it. The group shows its latest message. A member can show its current activity below its title, or its latest group post when there’s no activity to show. Private replies never appear in group previews. Group messages stay on the machine where you post them.

Open a grouped thread’s menu and choose **Thread naming**. **Automatic** lets the title follow changes in responsibility, **Suggested** lets you review changes with the lightbulb beside the activity, and **Fixed** keeps your chosen title. Renaming a thread yourself or undoing a rename sets it to **Fixed**. You can switch modes again or choose **Clear activity subtitle** without changing the title.

Title and activity updates happen during regular turns. They don't start a separate naming run. After a successful compaction, the next eligible turn can reassess the title. A background copy that was only prepared or discarded doesn't trigger a rename.

Pin one member with the pin beside **Snooze** and **Settle** in its sidebar row. The pin can receive unaddressed messages while working and introduce members when idle. The pin is encouraged to make ordinary decisions and challenge work that misses the original request. Linking a handoff with a reply lets T3 bring the original group text back to the member and the pin. Private exchanges stay private. Pinning doesn't grant extra permissions or bypass notification limits. Pin another member to replace the pin, or click the same pin again to remove it.

Click a sender's name to open their thread. Hover over the name to see the project, machine, branch, model and linked pull requests. In a thread, expand **Agent updates** to see incoming updates grouped during the same turn.

- **Notify now**: Type `@` in the message and choose a thread. For example, write `@Design check the spacing, then @Web update the layout.` Tags stay where you put them. Edit or delete them before sending to change who gets notified. You can also send a tag by itself.
- **Notify everyone**: Choose `@all` to reach every active member of the group on this machine. You can still address individual threads in the same message. A thread gets at most one direct notification per message, even if tagged more than once. A notification can reach a running thread or start a turn and use model allowance.
- **Edit a message**: Use **Edit from here** on your own original message in a group or inbox. Change the text, mentions or images, then review the later messages and DM turns that will be removed before sending. Only DMs with a safe checkpoint and no unrelated turns can be rewound. Busy or ambiguous conversations and copies in another chat can block the edit. Files and external actions are not undone. Cancel to return to your ordinary draft.
- **Group pictures**: Click the initials in a group header or choose **Change group picture** in its sidebar menu. The square thumbnail stays on this device. Choose **Remove group picture** to return to colored initials. In Thread rows, **Profile badge** takes the place of the project icon and uses the same pattern as the thread's chat avatar.
- **Missed notifications**: If a member could not be notified, the message identifies them. Use **Open thread** to follow up directly. Reacting is optional and never starts a turn.
- **See who's responding**: Look for a typing bubble after the last message or check the group's sidebar preview. Both show the first active thread and how many more are responding. Hover over the names or open the member list for detail. A thread may react or finish without posting. The indicator doesn't start turns or reveal drafts.
- **Reply to a member**: Reply to an unsettled member’s group message to send them your full reply without an @mention. This can start a turn or reach a running thread. If you mention anyone, only the addressed members are notified. Replies from other agents without a direct mention wait until the author is free. Reactions stay on the message and don’t start turns.
- **Leave a note**: A plain post notifies the pinned member, including during work. It can join the active turn or wait for the next one. With no available pin, the message stays in the group. Check the routing hint before sending. On the next regular user turn, a member can see a count of new group messages, not the messages themselves. A count doesn't use up the member's catch-up history.
- **Introduce a member** (web/desktop): Choose `/member`, leave **New member** selected, pick a project and settings, and say who needs help and what the member should own. The composer shows who will introduce them or whether the request goes directly to them. Sending **shares your words with the group**. For a private opening message, use **New thread in group** instead. Escape cancels the introduction and restores your draft.
- **Set group reasoning** (web/desktop): Send `/set-reasoning:high` alone to update every current member without notifying anyone, or prefix a message such as `/set-reasoning:med @all Review the draft`. Pick mentions as usual. The message waits for the updates and doesn't include the command. `med` means Medium, `prst` means Persistent, and `default` clears the override. Each member keeps their model and uses the setting for future turns, including in their own thread. Running turns are not restarted. If a model doesn't support the level, the composer keeps your draft.
- **What happens next**: An available pin can introduce the newcomer to a decision and the people involved. The newcomer gets your words and a selection of original exchanges before the pin’s account. Open **Original messages** on the introduction and expand **Later in the discussion** to see recent linked replies. This is a sample, not the whole history. If the pin is busy, absent or doesn't respond, the member starts independently. Both turns can use model allowance. The introduction itself is not permission to edit files.
- **Change a responsibility**: In `/member`, open **New member** and select an available member under **Change a member’s responsibility**. This keeps their thread, permissions and history. Group handoffs can bring back your request and the member’s own response. After compaction, a regular user turn can also recover feedback on later work in the same group.
- **Find the person to ask**: Open **Group members** and turn on **Show requests and replies**. Compare what you asked for with the member’s first linked reply. A reply may disagree with the request; delivery alone doesn't mean someone accepted it. Select a name to open that conversation.
- **Catch-up**: Each thread receives messages since its last successful catch-up in that group or inbox. Opening the conversation doesn't mark messages read for agents. Passive posts never start a turn or a summary. When a mention needs more than 16,000 tokens of history, T3 sends the older messages to the configured text generator and keeps recent messages verbatim. This uses model allowance. T3 reuses matching summaries and keeps the originals available. If summarization fails, the thread gets recent context and a way to look back; the unread position stays put.
- To change the threshold, set `groupChatCatchUpTokens` in the machine's `settings.json` (1,024–64,000). T3 counts the formatted history with the o200k_base tokenizer, separately from the current request. Other models may count tokens differently.
- **Share a screenshot**: Paste it into the group or thread inbox. Send it on its own or add a caption. Mention a thread in the same message to send it the image. Click a thumbnail to view it at full size.
- **Send a voice note** (web and desktop): Choose OpenAI or a connected environment for transcription in **Settings → Voice**. In a group or thread inbox, add an optional caption and mentions first. Hold the microphone and release to send, slide left to cancel, or slide up to keep recording hands-free. A click also starts hands-free recording. Pause to listen, resume or discard. At five minutes recording pauses for review.
- **Listen or read**: Select the waveform to seek and the speed button to cycle through 1×, 1.5× and 2×. Consecutive voice notes play in order. **Played** means playback reached the end on this device. **Transcript** shows the text shared with the room. Agents receive that text through normal chat routing, not a separate transcription per member. Editing changes the caption, not the recording. Forwarding a voice note from the app shares both the recording and transcript.
- **Reply, react or forward**: Use the controls beside a message. When you forward a group or inbox message, the confirmation lists any images that will go with it. Forwarding doesn't notify tagged threads again. Private transcript excerpts stay text-only. Find private replies and forwards in **Thread inbox**.

- **What each row shows**: On web and desktop, grouped rows show the member’s name and current work without the model name. On mobile, rows show only the details that differ between the group's threads.
- **Collapse a group**: Click or tap its heading. Groups in **Snoozed** and **Settled** start collapsed. On web and desktop, a collapsed group shows its most urgent thread status in place of the count. Mobile shows a status dot. Working and waiting threads take priority over unread results. On web and desktop, the sidebar starts with all groups closed after a reload.
- **Act on the group on mobile**: Long press the group's heading or tap its **⋯** to rename the group or ungroup its threads.
- **Act on the group** (web/desktop): Right-click the group's heading or open its **⋯** menu. It ungroups the group's threads, or opens **Edit group** to change its name and icon. Pin, settle, reopen, snooze, and wake act on the threads under that heading. **Unpin group** in **Pinned** unpins every pinned thread in the group, also threads in other projects and snoozed threads. Snoozed threads stay snoozed. A group with threads in more than one section has a heading in each. Each thread still has its own menu and hover controls. **Settled** lists a large group one page at a time: a count such as **10+** means more of the group's settled threads are below **Show more**.

## Catch up with Briefing

Desktop and the web app start in Chat. Restarting or reloading won’t generate a briefing, even if you left it open. Direct links still open the conversation you chose. Select **Briefing** at the top of the sidebar to read available chapters. Use **Generate recap** to write a fresh chapter for a group. **Chat** takes you back to the conversation you left.

Use **Customize briefing** to set a standing preference like “Separate yesterday’s releases from local prototypes,” or opt into generating missing recaps when you open Briefing. Preferences stay on this device for the selected set of environments. Generation uses model credits. The default Codex setup prefers an available Astra writer on the same account.

Numbered notes show the supporting messages and commits. The writer gets recent group messages and attachment names, not private conversations or image contents. For sessions with read access it also gets up to 12 recent commit subjects and short hashes from the groups’ local project checkouts, not file contents or diffs. A local commit is not proof of deployment. Chapters use at most 40 posts and 24,000 characters of source material per group.

## Settle, snooze, and archive

Use the thread menu. On web and desktop, `mod+z` undoes a change while the notice is visible.

- **Snooze** until a preset time, **Custom…** or **Indefinitely**. Work continues. Input requests, errors and messages can wake it early. Expand **Snoozed** in the sidebar and choose **Wake thread**. Edit presets in **Settings → Threads → Snooze options**.
- **Settle** keeps the thread searchable. Reopen from **Settled** or send a message. Idle terminals close and [settle actions](./t3-json.md) can run. Check [worktree cleanup](./project-settings.md#storage-cleanup) before leaving uncommitted work.
- **Archive** removes it from search and blocks messages, including scheduled tasks. Restore in **Settings → Archive**.

On web and desktop, drag from **Settle**, **Un-settle** or **Wake** across several rows. Press `Esc` to cancel.

![Dragging down from one thread's Settle button selects the threads below it; releasing settles all of them and the Settled count goes up](./images/drag-to-settle.webp)

## Link a pull request

Open PRs matching the branch link automatically. Right-click a PR link on web or desktop to link or unlink it. By default, seven idle days or a merged or closed PR can settle a thread. Other open linked PRs prevent PR-based settlement. Active work and pending input block automatic settlement.

Change the rules in **Settings → Threads** or choose the thread title → **Auto-settle behavior → Never**. See [PR watching](./source-control.md#linked-pull-requests-and-watching).

## Resume after a usage limit

Choose **Resume** in an empty composer after reset. If the provider gives a reset time, choose **Resume at reset** or **Snooze until reset**. Set defaults in **Settings → Threads**. A thread set to resume continues early once its usage readings show the used-up limit clearing. Choose **Cancel auto-resume** to stop retries.

- **Delegated work** can wait up to five minutes for a known quota reset. For longer waits, the parent receives the limit and reset time. Settling or archiving the parent prevents automatic retries of its local subagents. A **Resume at reset** choice on the child still applies. Cancel a task you’ve replaced so it stays stopped.
- **Workflow steps** follow the workflow’s retry policy. You can still choose **Resume at reset** on a specific step.

## Side chats

On web or desktop send `/side <question>` or `/btw <question>`, or select reply text and choose **Ask in side chat**. The side chat shares the parent's folder, permissions and starting context. Find it under **Side chats** in thread details or above the mobile composer. Choose **Add to chat** to bring back results. Deleting or archiving the parent also affects its side chats.

![The right panel, highlighted, open beside a thread. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

Side chats and [subagents](./subagents.md) open beside the thread. Cmd/Ctrl-click to open in the main view. Change the default in **Settings → Chat**. For a separate desktop window enable **Settings → Labs → Thread pop-out windows** and choose **Pop out into window** from the thread menu.
