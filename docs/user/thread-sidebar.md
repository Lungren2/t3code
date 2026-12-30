# Working with threads

Use a separate thread for each task. Choose **New worktree** when a task needs its own Git branch and working directory; threads sharing a checkout share its branch, so T3 Code blocks branch switches while one is running.

## Catch up with Briefing

Desktop and the web app start in Chat. Restarting or reloading won’t generate a briefing, even if you left it open. Direct links still open the conversation you chose. Select **Briefing** at the top of the sidebar to read available chapters. Use **Generate recap** to write a fresh chapter for a group. **Chat** takes you back to the conversation you left.

Use **Customize briefing** to set a standing preference like “Separate yesterday’s releases from local prototypes,” or opt into generating missing recaps when you open Briefing. Preferences stay on this device for the selected set of environments. Generation uses model credits. The default Codex setup prefers an available Astra writer on the same account.

Numbered notes show the supporting messages and commits. The writer gets recent group messages and attachment names, not private conversations or image contents. For sessions with read access it also gets up to 12 recent commit subjects and short hashes from the groups’ local project checkouts, not file contents or diffs. A local commit is not proof of deployment. Chapters use at most 40 posts and 24,000 characters of source material per group.

## Filter the thread list

On web and desktop, open **Projects** beside Search. If you have multiple environments, expand **All environments** and uncheck the ones you want to hide. This also hides their drafts and search results. Check **All environments** to show everything again.

The app remembers your choices on this device. New environments appear by default. If you hide the last environment that contains your selected project, the filter switches to **All projects**. If you uncheck every environment, the app remembers the project and restores it when you select an environment that contains it.

## Start a thread

- **Web and desktop**: **New thread** opens the project picker when you have multiple open projects (unless the sidebar is filtered to one project). `Shift`-click to start in the current project. To reuse an existing worktree, choose **New thread in this worktree** from the branch toolbar.
- **Mobile**: **New thread** uses the current, filtered, or last-opened project. Disable **Settings → General → Use last project** to pick every time.
- **Defaults**: New threads inherit your last mode. See [how T3 Code chooses the model](composer.md#custom-models-and-defaults).

### Start without a project

Threads don't require a project. Pick **No project** (or press `mod+alt+n` on web/desktop) to start a scratch thread in `~/.t3/scratch/<date>-<slug>-<id>`.

- Deleting a scratch thread leaves its folder on disk.
- Git branch, worktree, and diff controls are hidden (and scratch threads are unavailable if your T3 data directory itself is inside a Git repo).
- Choose **Turn into project** from the thread menu to make the folder a project in place. To start a repository, choose **Initialize Git** in [Git actions](./source-control.md#show-git-actions).

### Start in the background and multi-model runs

- **Background start** (web/desktop): Press `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) in a new thread to submit it and immediately open another draft with the same workspace mode and base branch.
- **Send and go to next** (web/desktop): Press the same shortcut in an existing idle thread to send and open the next thread in the list. After the last thread, it opens a new thread. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.
- **Same prompt, multiple models** (web/desktop, Git projects): `Shift`-click models in a new thread's model picker to select several. Sending starts a separate thread and worktree for each model.

## Move a thread on the same machine

Choose **Move to project…** from an idle thread's menu or the command palette. The thread keeps its conversation and link. The next message runs in the destination project folder. Files stay in the folder where you left them.

If a turn fails because its workspace folder is missing, T3 pauses sending and shows recovery options at the end of the conversation. If you restore the folder yourself, use **Check again** to re-enable sending.

- **Change project folder** opens the folder picker on the thread's machine. Threads that use the project folder pick up the new path. For a thread in a missing worktree, **Choose folder** changes that thread's workspace.
- **Continue without project** moves only this thread to an empty folder managed by T3 Code. Use **Move to project…** when you want to attach it to a project again.

## Sidebar layout and organization

- **Resize or hide** (web/desktop): Drag the sidebar's right edge past its minimum width to hide it; hover the left window edge and click or drag the handle to bring it back.
- **Drop files onto a thread** (web/desktop): Drag files from your computer onto any thread row to open it and attach them to its composer.
- **Pin and reorder**: Pin a thread from its menu or drag threads between **Pinned**, **Active**, and **Settled** (or drag out of **Snoozed** to wake). On mobile, use **Arrange threads** or **Move up / Move down** in the thread menu. Custom order syncs across devices (requires an up-to-date server).
- **Undo** (web/desktop): Unpinning, settling, snoozing, archiving, or discarding a draft shows a 5-second **Undo** toast (`mod+z`).
- **Titles**: Choose **Regenerate title** from a thread's menu, or customize title style in **Settings → Threads → Text generation → Thread title instructions** (global or per-project).

### Working section (beta)

Enabled by default (**Settings → General → Working section**, per device). Unpinned threads that are actively running—or waiting on subagents, watched PRs, or monitors—collapse into a **Working** section below Active, and return to the top of Active when they finish, fail, or need input. Threads in a group (beta) stay with their group in Active or Pinned.

On web and desktop, drag a thread in **Active** to change its position. When a thread returns from **Working**, it goes to the top of **Active**. The other threads keep their order.

### Thread groups (beta)

A group post can include a diagram, a Markdown preview, or an explicitly shared plan or HTML visualization. A member can attach its own completed plan or HTML render to a caption using `shareItemId` on a group post. Sharing the result does not give the room control of the originating thread. HTML visualizations reference the original attachment, so deleting the source can make the visualization unavailable. Live MCP apps stay in their thread.

Enable **Settings → Labs → Thread groups** for each machine. The setting belongs to the machine, so web, desktop, and mobile all follow it. A group keeps threads with a shared goal together in the sidebar. Its threads can be in different projects and on different machines.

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
  **Add to group** and **Move to group** hide a group once all its threads are settled. Reopen a thread to list the group again. Typing a listed group's name joins it. Typing a settled group's name creates a separate group.

- **Add threads** (web/desktop): Open a thread's sidebar menu and choose **Add to group…**. When the menu has more organize actions, it is under **Organize**. In the dialog, pick a group, or type a name and click **Create group**. **Remove from group** takes a thread out.
- **Add threads** (mobile): Long press a thread and open **More** (iOS) or **More → Organize** (Android). **Add to group** lists the groups to join and **New group…**, which asks for a name. When there is no group to join, **Add to group…** asks for a name right away. For a thread already in a group, **More → Group** (iOS) lists the other groups, **New group…**, and **Remove from group**; on Android, **Move to group** and **Remove from group** show.
- **Add several threads** (web/desktop): Select the threads and right-click one of them. Choose **Add to group**, then pick a group or **New group…**. When there is no group to join, **Add to group…** opens the same dialog. In both menus, **Add** becomes **Move** when the thread, or any selected thread, is already in a group.
- **Start a thread in a group**: Choose **New thread in group** in the group's **⋯** menu. It opens a draft that joins the group when you send it. When the group's threads are in more than one project or on more than one machine, pick where the thread starts. The draft is separate from the project's normal new-thread draft.
- **Drag** (web/desktop): In **Pinned** and **Active**, drop a thread on a group's heading or between its threads to add it. Drag a thread out of the group to remove it. Drag the heading to move the whole group. In **Active**, groups list above ungrouped threads.
- **Threads an agent starts**: When a thread starts another thread, the new thread joins its group. If the first thread has no group, both join a new group named after it. This also applies to a thread started on a linked machine when both machines have the setting on. A fork joins the group of the thread you forked, and a thread with no group joins a new group with its first fork. Subagents, side chats, delegated tasks, and workflow steps do not join groups, and a thread one of them starts gets no new group. A thread you take out of a group stays out. If you take the first thread out, the next thread it starts joins a new group with it.
- **Ask an agent**: Agents can read each thread's group and add or remove threads, on this machine and on linked machines. Ask one to organize your threads, or schedule a task that keeps them organized. Agents can also choose an icon for a group.
- **What each row shows**: On web and desktop, grouped rows show the member’s name and current work without the model name. On mobile, rows show only the details that differ between the group's threads.
- **Collapse a group**: Click or tap its heading. Groups in **Snoozed** and **Settled** start collapsed. On web and desktop, a collapsed group shows its most urgent thread status in place of the count. Mobile shows a status dot. Working and waiting threads take priority over unread results. On web and desktop, the sidebar starts with all groups closed after a reload.
- **Act on the group on mobile**: Long press the group's heading or tap its **⋯** to rename the group or ungroup its threads.
- **Act on the group** (web/desktop): Right-click the group's heading or open its **⋯** menu. It ungroups the group's threads, or opens **Edit group** to change its name and icon. Pin, settle, reopen, snooze, and wake act on the threads under that heading. **Unpin group** in **Pinned** unpins every pinned thread in the group, also threads in other projects and snoozed threads. Snoozed threads stay snoozed. A group with threads in more than one section has a heading in each. Each thread still has its own menu and hover controls. **Settled** lists a large group one page at a time: a count such as **10+** means more of the group's settled threads are below **Show more**.
- **Order**: A group stays in place while its threads run, ask for input, or finish, also with the **Working** section on. The first thread in the group lists first, and new threads join below the others. Snoozed and settled threads stay in their sections.
- **Snoozed groups**: A thread you add to a group whose open threads on that machine are all snoozed is snoozed with them, until the latest wake time set when it joins. Settled and archived threads do not count, and a thread that waits on you stays awake.

While the setting is off for a machine, its threads list as normal threads on every device, and its agents cannot see or change groups. The threads keep their groups, which show again when you turn the setting on. A group with threads on several machines shows only the threads from machines that have it on.

Mobile cannot drag threads or add several selected threads to a group; use web or desktop for those. Threads on a machine with an older server cannot join a group until you update it. Rename and ungroup do not reach archived threads, or older settled threads this device has not loaded.

### Group threads by project

Enable **Settings → General → Boring sidebar (group by project)** on web, desktop, or mobile (per device) to group active threads into collapsible project folders. Pinned threads stay above; Snoozed and Settled stay below. In this mode, the Working section and active thread reordering are disabled (dragging a thread onto the composer on web/desktop still works). On web and desktop, drop a thread on another project's folder to open **Move to project…** with that project first.

On web and desktop, set **Settings → General → Project order** to **Manual**, then drag a project heading onto another heading to move the folder and its threads. Pinned projects stay above unpinned projects.

## Settle, snooze, and archive

| Action      | When to use          | Effect                                                                                                                                         |
| ----------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settle**  | Task is done for now | Moves to **Settled**; stays searchable; any new message reactivates it. Closes idle terminals (and stops actions with `stopOnSettle: true`).   |
| **Snooze**  | Defer until later    | Hides until wake time (thread keeps working in the background). Wakes early on approvals, questions, errors, or new messages.                  |
| **Archive** | Out of the way       | Leaves sidebar and search; lives in **Settings → Archive**. Refuses new messages (including from agents and scheduled tasks) until unarchived. |

> Tip: If a scheduled task targets a thread, settle it instead of archiving—archiving causes scheduled runs to fail.

### Settlement rules and hooks

- **Automatic settlement** runs even while your apps are closed. By default, the server settles a thread after 7 days of inactivity or when [its PR](#link-a-pull-request) merges or closes. Active work, pending questions or approvals, and background work the agent is waiting for block automatic settlement. Configure rules in **Settings → Threads** (per environment or **All environments**), including **Keep threads with a PR**. You can ask an agent to merge a PR and keep the thread open. With the built-in merge tool, that PR stays linked and its merge cannot settle the thread, even after a later wake. The inactivity rule still applies.
- **Per-thread override**: Click the thread's title above the chat → **Auto-settle behavior → Never** to exempt a single thread.
- **Drag-to-settle** (web/desktop): Press and drag down/up from a thread's **Settle**, **Un-settle**, or **Wake** button to act on a contiguous range (`Esc` cancels).
- **Offline settle/snooze**: Queues locally (**Pending** / **Waiting to sync**) and syncs on reconnect; remote changes take precedence if the thread changed in the meantime.
- **Worktree cleanup on settle**: Enable **Run in the thread's worktree when the thread settles** on a project action (or `"runOnSettle": true` in `t3.json`), e.g. `cargo clean`, to reclaim disk space automatically in worktree threads.

![Dragging down from one thread's Settle button selects the threads below it; releasing settles all of them and the Settled count goes up](./images/drag-to-settle.webp)

### Snooze options

Customize presets in **Settings → Threads → Snooze options** (durations like `3 hours` or times like `9:00 PM tomorrow`), or pick **Snooze → Custom…** for an exact date/time or duration. **Snooze → Indefinitely** keeps a thread snoozed until you wake it (it still wakes early on approvals, questions, errors, or new messages). Choose **Wake thread** to bring a thread back early.

## Link a pull request

The server automatically links open PRs matching an unsettled thread's branch. On web/desktop, right-click any PR link in a thread and choose **Link to thread** or **Unlink from thread** to override it.

Merging or closing a PR can settle the thread if you opened it there, checked it out there, or linked it yourself. This also applies to other PRs in the same stack. While any linked PR is open, merging or closing another PR cannot settle the thread.

An agent can also designate a PR for review when it launches a dedicated thread. That PR can settle the review thread even in a separate worktree. A fork keeps the PR link but loses the review designation. Asking for a review in an existing thread or having the agent link a PR for context doesn’t give it that designation.

## Find and reference work

- **Command palette** (`Cmd/Ctrl+K`): Searches threads across connected environments by title, branch, PR, project, and message contents (use `"exact phrase"` for exact matches). On mobile, use the thread list search (or `Cmd+K` on iPad with a keyboard).
- **Copy reference**: Copies the linked PR URL if one exists, otherwise a thread link that pastes into any composer as a thread chip. Use **Copy link** in the thread menu (or **Copy thread** on mobile) to force a thread link, or **Copy other → Thread ID** for scripts and the `t3` CLI.

## Usage limits, subagents, and thread details

- **Usage limits**: When a provider hits a rate/usage limit (**Limited**), press **Resume** in an empty composer after reset (or send a message). If the provider reports a reset time, choose **Resume at reset** or **Snooze until reset**—or enable defaults in **Settings → Threads** (**Resume after usage limits** / **Snooze until limits reset**). If the provider refuses a scheduled resume without giving a new reset time, T3 Code retries after 2, 5, and 15 minutes. Choose **Cancel auto-resume** or stop the thread to cancel the next retry.
- **Subagents**: Follow delegated work in the conversation or tap the agent count beside the collapsed work duration on mobile. On web and desktop, you can also use **Lineage** or the right panel's **Subagents** tab. With proactive panels enabled, the tab opens automatically when a new subagent starts. After you dismiss it, it stays closed until another subagent starts or you reopen it. Stopping a parent thread also stops its delegated subagents. Subagents started internally by the provider are read-only. Message the parent thread instead.
- **Running dev servers** (web/desktop): The thread details card lists local servers started by the thread's terminals or Claude agent with their ports. Click one to open it in the browser panel, or **Stop** to end it (macOS/Linux only).
- **Customize thread details**: Right-click the thread details card or open **Settings → Appearance → Thread details** to show or hide rows. [Git actions](./source-control.md#show-git-actions) is hidden by default on web and desktop.

## Open a thread beside the one you are in

On web and desktop, subagents, side chats, and [threads on linked machines](./remote-access.md#read-a-linked-machines-threads) open as a tab in the right panel by default so your main thread stays visible.

![The right panel, highlighted, open beside a thread. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

- Hold `Cmd`/`Ctrl` while clicking (or middle-click) to open in the main view instead.
- Change the default in **Settings → Chat → Open subagents and side chats in**.
- From a right-panel tab, choose **Open in main view** to promote it.
- On mobile, they open in the inspector where available, or full screen otherwise.

## Pop a thread out into its own window (beta)

In the desktop app, enable **Settings → Labs → Thread pop-out windows**. Then choose **Pop out into window** from the thread's title menu, its right-click menu in the sidebar, or the command palette. You can also bind a key to `thread.popout`. The thread opens in its own window, so you can keep it on another screen while you work in the main window.

- A pop-out shows one thread with its thread details, terminal, and right panel. Files, diffs, pull requests, and commands you open or run there stay in that window. It has no thread list.
- To bring a thread back, choose **Return to main window** from the pop-out's title menu, or **Bring back here** in the main window. Closing the pop-out also returns the thread, and leaves the main window where it is. A running turn and open terminals continue.
- When you follow a link to another thread from a pop-out, its own window comes forward if it has one. Otherwise, the thread opens in the main window. A quote takes you to the quoted text in the window that shows it.
- New threads, Settings, and the command palette open in the main window. The pop-out stays open.
- A browser tab that the desktop app hosts stays in the main window. Its tab in the pop-out offers **Return to main window to view browser**. Side chats and other threads opened as right-panel tabs show again when the thread returns.
- Pop-outs close with the main window.

## Side chats

Ask a quick side question about a thread without polluting its history. A side chat starts with the parent thread's context, folder, model, and permissions while the parent keeps working.

- **Start** (web/desktop): Send `/side <question>` or `/btw <question>`, or choose **Side chat** from the right panel's **+** menu.
- **Ask about a passage** (web/desktop): Select text in an assistant message or an HTML preview in the chat and click **Ask in side chat**. A new side chat opens with the selection quoted in its composer. Nothing is sent until you send it, and the parent thread's draft stays as it is. The action shows once the thread's worktree is set up, and needs a server that supports side chats.
- Side chats stay in their original project. To continue in another project, choose **Fork from this response** under a reply, then move the new thread. On web and desktop, **Context from** links back to the thread that supplied the side chat's context.
- **Find later**: Listed under **Side chats** in thread details (web/desktop) or above the composer (mobile); hidden from the main sidebar.
- **Bring results back**: Click **Add to chat** in the side chat, or `@`-mention its title in the parent composer (not readable by external OpenCode servers).
- **Lifecycle**: Closing an unused side chat deletes it. Deleting or archiving the parent thread deletes or archives its side chats.
