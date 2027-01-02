# Codex

Choose **Set up** on the Welcome page or **Settings → Providers → Codex → Sign in**. For another device, enable device code sign-in in ChatGPT security settings and enter the displayed code on the linked page. Alternatively choose **Use API key** or run `codex login` on the host.

## Use multiple accounts

Choose **Settings → Providers → Add provider → Codex** for a second CLI login. Sign in on the host using a fresh directory.

```bash
mkdir -p ~/.codex_personal
CODEX_HOME=~/.codex_personal codex login
```

| Instance       | Config folder | Account folder      |
| -------------- | ------------- | ------------------- |
| Codex Work     | `~/.codex`    | _(leave empty)_     |
| Codex Personal | `~/.codex`    | `~/.codex_personal` |

![Settings → Providers with a Codex instance selected; its Config folder and Account folder fields are highlighted](./images/provider-instance-card.webp)

- Both instances must share the same **Config folder**. Keep the account folder fresh—don't copy your full Codex home into it.
- The second account needs file-based credential storage (`auth.json`); see [OpenAI's credential storage guide](https://learn.chatgpt.com/docs/auth#credential-storage).
- Use a separate **Config folder** (no account folder) if you want completely isolated sessions.

To switch accounts mid-thread, pick another compatible Codex instance sharing the same **Config folder** from the model picker.

## Connect a ChatGPT account

**Add provider → Codex → Connect a ChatGPT account instead** (**ChatGPT** on mobile) runs a separate copy without CLI features such as image generation, subagents and usage windows. If remote sign-in stalls, paste the full localhost redirect into the sign-in panel.

On web or desktop finish work before **Switch to Codex CLI → Switch**. Switching stops running threads and resumes from summaries. Check the CLI login first, especially on the main instance. **Switch back** reverses the choice.

## Features and options

- **Persistent** reasoning can consume limits faster. T3 Code overrides `model_reasoning_effort` when you explicitly select a level.
- For supported accounts enable image generation in new sessions with `-c features.image_generation=true` in **Launch arguments**. For audio install and enable Sound and type `$sound`.
- For MCP OAuth select **Settings → Tools → Sign in**, approve in your browser and paste the redirect into **Finish sign-in**.
- `/feedback <description>` uploads the conversation and Codex logs to OpenAI.

## Edge and Chrome extensions on Windows

This fork has an experimental Windows host for the [ChatGPT browser extension](https://learn.chatgpt.com/docs/chrome-extension). It requires a working extension and an existing Codex installation with the unified computer-use plugin enabled, using the four-field browser access v1 handshake. T3 Code's built-in preview uses a separate browser session.

Access is off by default. To let regular Codex chats request browser access, set this in your local desktop launcher before starting T3 Code:

```powershell
$env:T3_CODEX_BROWSER_ACCESS = "interactive"
```

Fully quit the previous instance first. Anyone who can send messages from a connected client, including a remote client, can request access to the Windows host's browser. Delegated agents, scheduled prompts (even in an existing chat), and automated continuations are excluded. Browser approval requests from the unified plugin still appear in chat, even in Full access.

To limit access to one thread instead, set `T3_CODEX_BROWSER_THREAD_ID` to the thread ID from its link. This takes precedence over interactive mode. To revoke access, remove both settings from the launch environment and restart. This does not remove previously saved site permissions in the browser or plugin.
