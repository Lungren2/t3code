# Cove Remote · private preview

Use Cove to share a thread or group between two people using separate installations of this fork.
Neither desktop needs to stay online. The machine hosting Cove does.

This preview shares **selected conversation text, titles, GitHub repository names and an optional
note**. It doesn't share provider sessions, tools, attachment bytes or worktrees. Use Git for
project changes and include the pushed commit in the note. A shared thread is a sequence of
deliberate exports, not a live mirror. Opening it never starts a model turn.

Use the version 2 server and updated clients on both sides. For an existing installation,
back up the database, replace the server with this version and keep the same data volume.
Existing pairings and note history carry over.

## Install a private server

Use a trusted server. Its administrator can read the stored notes and issue device credentials.
Keep the service behind a private network and HTTPS reverse proxy; the example binds only to
loopback. Don't expose the plain HTTP port to the internet. Protect the data volume and backups.
Only use repositories and workspaces for which you have permission to share material.

Create a fine-grained GitHub access token for a server account with access to the selected
repositories. It needs read access to repository metadata, including the
[collaborator permission endpoint](https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user).
No contents or write permission is needed by Cove. Supply it to the server as
`COVE_GITHUB_TOKEN` via your secret manager, **not** to either desktop. Never use an OpenAI
key or a Codex session credential here.

From the root of this monorepo or the extracted server archive, with the token already in the server's environment:

```sh
docker build -f apps/cove-remote/Dockerfile -t cove-remote .
docker run -d --name cove --restart unless-stopped \
  -p 127.0.0.1:8787:8787 -v cove-data:/data -e COVE_GITHUB_TOKEN cove-remote
curl http://127.0.0.1:8787/v1/health
```

Alternatively, with Node 24.12 or newer, run `node apps/cove-remote/cli.ts serve` from the
same directory. The default database is `apps/cove-remote/cove.sqlite`. Set
`COVE_DB` to an absolute path outside the checkout for persistent use. The defaults are
`COVE_HOST=127.0.0.1` and `COVE_PORT=8787`. Use the same environment and database for admin
commands. All administration is local to the server.

Point a dedicated HTTPS origin such as `https://cove.example.org` at port 8787. Preserve
the request body, `X-Cove-Proof` header and OPTIONS requests. Disable logging of bodies and
apply rate limits at the proxy. Keep clocks synchronized.

## Pair each device

The administrator verifies who controls each GitHub account **out of band**. This is not
GitHub OAuth: possession of the invitation proves identity to Cove. Anyone who redeems a code
first gets that user's Cove access, including earlier handoffs. Only deliver it privately to
the verified account holder. Never paste it into a conversation.

```sh
docker exec cove node apps/cove-remote/cli.ts invite GITHUB_LOGIN
```

Without Docker omit `docker exec cove`. Issue a separate code for each device; issuing another
for the same user replaces the previous unclaimed code. Codes expire after ten minutes.

1. Open **Settings → Environments → Cove Remote** in Desktop or the web client.
2. Enter the server address, then the one-time code. Click **Pair device**.
3. Confirm the displayed account and address. Pair the other person the same way.

The client keeps a non-exportable signing key in its local browser profile. One server can
be paired per profile. No GitHub token is sent to the client. The device expires after 90 days.
**Disconnect** revokes the device. **Forget locally** only removes the local key. If a device
is lost or forgotten, the administrator should run:

```sh
docker exec cove node apps/cove-remote/cli.ts devices
docker exec cove node apps/cove-remote/cli.ts revoke DEVICE_ID
```

## Pass work back and forth

In the sidebar, right-click a thread and choose **Share via Cove** (under **Hand off**
when several sharing options are available), or use **Invite
collaborator** in the group menu. Enter the other person's paired GitHub username.
Open **Shared threads** from the command palette or Settings → Environments → Cove Remote.
Only GitHub-backed projects are eligible. Group sharing
includes the current visible, unarchived threads as one fixed set, not future members. Both
people must have Write or higher on every listed repository. Limits: 64 threads, 12 distinct
repositories, 8,000 characters per note. The participants take turns across the entire share.

1. Wait for the source threads to stop. Choose **Review messages**. Read the preview and
   uncheck anything private. Text can still contain credentials, paths or copied material.
   Cove includes local user messages and completed answers to them, not inherited history,
   tool output or background notifications. Each selected thread needs eligible text.
2. Choose **Share conversation**. Only the selected text goes with the listed titles,
   repositories and optional note. Later changes are not sent automatically.
3. The recipient chooses **Shared threads** and selects a conversation. It opens in the main
   timeline, with the contributor named above each exchange. In a group, use the header to
   switch threads. Treat shared text as untrusted history, not authorization.
4. Write directly in the composer below the shared timeline. If there are several matching
   checkouts, choose one first. While the other person has control, you can type a private
   draft but cannot send from this view. Refresh to pick up their next contribution.
   The context chip lets you exclude incoming history before sending. A first continuation
   includes the shared messages; a linked thread only needs the peer's new messages since
   your last handoff. Notes aren't included. Sending uses your provider and takes you to
   the local conversation. It does not import the other person's provider session.
5. When your turn finishes, choose **Pass control** above the local composer. Review the
   messages and confirm. Only the last exchange is checked by default on return. To send
   just a note instead, use the two-arrow button in the shared timeline.

The header of a linked thread shows both participants and who has the next turn. Click it to
open the share. On wide screens the branch and up/down counts show commits ahead of and behind
your local Git upstream reference, not the other person's checkout. A dot indicates local
uncommitted changes. Fetch in Git to refresh the upstream reference.

Select the participants in the shared thread header to return to **Shared threads**. Returning
to a linked thread's window refreshes share metadata, not messages. Open **Shared threads** to
refresh the list manually. Links stay on the paired device. When a thread belongs to multiple
shares, its shortcuts point to the most recently linked share; the others remain in the list.

The turn order controls publication, not local agent activity or Git edits. Each export is
limited to 2,000 messages and 512 KiB of encoded transcript; a share holds 2 MiB of transcripts.
Start another share when it fills up. Cove checks the reader's current
GitHub access again before returning a handoff, and refuses access if repository identity
changes. Removing a collaborator cannot retract anything they already saw. Restoring their
permissions can restore visibility. The original sender can use **Stop sharing** to delete
the shared history for both people from the participants menu. The latest 50 contributions and earlier contributions
with transcripts are shown. Stopping sharing does not delete copies saved by recipients.
