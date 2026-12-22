import {
  ChatAttachmentId,
  ThreadId,
  type GroupChatInput,
  type GroupChatMessage,
} from "@t3tools/contracts";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { ConversationMessage } from "./ConversationMessage";
import { editIn, GroupComposer } from "./GroupComposer";
import "~/index.css";

it("shares a member request with the group and distinguishes reorientation from creating a thread", async () => {
  const group = { id: "introductions", name: "Studio" };
  const guide = { ...makeThreadFixture({ id: ThreadId.make("guide"), title: "Sage" }), group };
  const peer = { ...makeThreadFixture({ id: ThreadId.make("peer"), title: "Finn" }), group };
  const members = [guide, peer];
  const send = vi.fn<(_action: GroupChatInput["action"]) => Promise<void>>(async () => {});
  await using screen = await render(
    <GroupComposer
      room={{ groupId: group.id }}
      environmentId={guide.environmentId}
      names={new Map(members.map((thread) => [thread.id, thread.title]))}
      members={members}
      pinned={guide}
      editorRef={createRef<ComposerPromptEditorHandle>()}
      send={send}
    />,
  );
  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "/member ");
  await expect.element(screen.getByText("Visible to Studio", { exact: false })).toBeVisible();
  await expect
    .element(screen.getByText("Ask Sage for an introduction", { exact: false }))
    .toBeVisible();
  const reason = screen.getByRole("textbox", { name: "Responsibility" });
  await userEvent.type(reason, "People miss replies");
  expect(send).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Share and add member" }));
  const request = send.mock.calls[0]?.[0];
  expect(request).toMatchObject({
    type: "introduce",
    guideId: guide.id,
    create: { source: guide.id },
    text: "People miss replies",
  });
  if (request?.type !== "introduce") throw new Error("Expected an introduction");
  expect(request.threadId).not.toBe(guide.id);
  const start = screen.getByRole("button", { name: "Give someone a responsibility" });
  await userEvent.type(
    screen.getByRole("textbox", { name: "Message" }),
    "Own the conversation itself",
  );
  await userEvent.click(start);
  const choose = (name: string) =>
    userEvent.click(page.getByRole("menuitem", { name, exact: true }));
  const recipient = (name: string) => screen.getByRole("button", { name, exact: true });
  await userEvent.click(recipient("New member"));
  await choose("Sage");
  await expect.element(screen.getByText("Send directly", { exact: false })).toBeVisible();
  await userEvent.click(recipient("Update Sage"));
  await choose("New member");
  await expect.element(reason).toHaveTextContent("Own the conversation itself");
  await userEvent.click(recipient("Cancel"));
  await expect
    .element(screen.getByRole("textbox", { name: "Message" }))
    .toHaveTextContent("Own the conversation itself");
  expect(send).toHaveBeenCalledTimes(1);
  await userEvent.click(start);
  await userEvent.click(recipient("New member"));
  await choose("Finn");
  await expect.element(recipient("Update Finn")).toBeVisible();
  await expect
    .element(screen.getByText("Ask Sage for an introduction", { exact: false }))
    .toBeVisible();
  await userEvent.click(recipient("Share responsibility change"));
  expect(send.mock.calls[1]?.[0]).toEqual({
    type: "introduce",
    id: expect.any(String),
    guideId: guide.id,
    threadId: peer.id,
    text: "Own the conversation itself",
  });
});

it("updates an open receipt without counting mentions or changing the message height", async () => {
  const { environmentId } = makeThreadFixture();
  const writer = ThreadId.make("writer");
  const reviewer = ThreadId.make("reviewer");
  const message: GroupChatMessage = {
    id: "read-status",
    seq: 1,
    at: 1,
    author: { threadId: null, title: "You" },
    text: "Please check the latest changes.",
    mentions: [writer],
    undelivered: [],
    reactions: [],
  };
  const row = (post: GroupChatMessage) => (
    <div className="w-80">
      <ConversationMessage
        environmentId={environmentId}
        message={post}
        sender={undefined}
        names={
          new Map([
            [writer, "Writer"],
            [reviewer, "Review team"],
          ])
        }
        group
        onOpen={vi.fn()}
        react={vi.fn()}
        onReply={vi.fn()}
        onPrivate={vi.fn()}
        onForward={vi.fn()}
        onJump={vi.fn()}
      />
    </div>
  );
  await using screen = await render(row({ ...message, seenBy: [] }));
  const article = screen.getByRole("article").element();
  const height = article.getBoundingClientRect().height;
  await userEvent.click(screen.getByRole("button", { name: "Sent", exact: true }));
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("No confirmed reads yet.")).toBeVisible();
  await screen.rerender(row({ ...message, seenBy: [reviewer] }));
  await expect.element(dialog.getByText("Review team")).toBeVisible();
  expect(dialog.getByText("Writer").query()).toBeNull();
  await screen.rerender(row({ ...message, seenBy: [reviewer, writer] }));
  await expect.element(dialog.getByText("Writer")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "Seen by 2" })).toBeVisible();
  expect(article.getBoundingClientRect().height).toBe(height);
  await screen.rerender(row(message));
  expect(screen.getByRole("button", { name: /^(Sent|Seen by)/ }).query()).toBeNull();
});

it("confirms inbox edits against a fresh preview without losing tags, images or the unsent draft", async () => {
  const member = makeThreadFixture({ id: ThreadId.make("inbox-edit"), title: "Review" });
  const { environmentId } = member;
  const room = { threadId: member.id };
  const names = new Map([[member.id, member.title]]);
  const original: GroupChatMessage = {
    id: "original",
    seq: 1,
    at: 1,
    author: { threadId: null, title: "You" },
    text: "Ask @Review now",
    mentions: [member.id],
    inlineMentions: [{ start: 4, end: 11, threadId: member.id }],
    attachments: [
      {
        type: "image",
        id: ChatAttachmentId.make("screen"),
        name: "screen.png",
        mimeType: "image/png",
        sizeBytes: 42,
      },
    ],
    reactions: [],
    undelivered: [],
  };
  const send = vi.fn<(_action: GroupChatInput["action"]) => Promise<void>>(async () => {});
  const previewEdit = vi.fn(async (_id: string) => ({
    token: "latest",
    messageCount: 2,
    threads: [{ threadId: member.id, title: member.title, turnCount: 1 }],
  }));
  await using screen = await render(
    <>
      <ConversationMessage
        environmentId={environmentId}
        message={original}
        sender={undefined}
        names={names}
        group={false}
        onEdit={() => editIn(environmentId, room, original, names)}
        onOpen={vi.fn()}
        react={vi.fn()}
        onReply={vi.fn()}
        onPrivate={vi.fn()}
        onForward={vi.fn()}
        onJump={vi.fn()}
      />
      <GroupComposer
        environmentId={environmentId}
        room={room}
        names={names}
        members={[member]}
        editorRef={createRef<ComposerPromptEditorHandle>()}
        previewEdit={previewEdit}
        send={send}
      />
    </>,
  );
  const editor = screen.getByRole("textbox", { name: "Message" });
  await userEvent.type(editor, "Unsent");
  const begin = async () => {
    await userEvent.hover(screen.getByRole("article"));
    await userEvent.click(screen.getByRole("button", { name: /More actions for/ }));
    await userEvent.click(page.getByRole("menuitem", { name: "Edit from here" }));
  };
  await begin();
  await expect.element(editor).toHaveTextContent(original.text);
  await userEvent.type(editor, "{End} discard{Escape}");
  await expect.element(editor).toHaveTextContent("Unsent");
  await begin();
  await expect.element(screen.getByRole("button", { name: "Remove screen.png" })).toBeVisible();
  const review = screen.getByRole("button", { name: "Edit from here" });
  await expect.element(review).toBeDisabled();
  await userEvent.type(editor, "{End} please");
  previewEdit.mockRejectedValueOnce(new Error("Unrelated DM work"));
  await userEvent.click(review);
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Unrelated DM work");
  await expect.element(editor).toHaveTextContent("Ask @Review now please");
  expect(send).not.toHaveBeenCalled();
  previewEdit.mockResolvedValueOnce({ token: "discarded", messageCount: 1, threads: [] });
  await userEvent.click(review);
  expect(previewEdit).toHaveBeenCalledWith(original.id);
  await userEvent.click(page.getByRole("button", { name: "Keep editing" }));
  expect(send).not.toHaveBeenCalled();
  await expect.element(editor).toHaveTextContent("Ask @Review now please");
  await userEvent.click(review);
  await userEvent.click(page.getByRole("button", { name: "Rewind and send" }));
  expect(previewEdit).toHaveBeenCalledTimes(3);
  expect(send).toHaveBeenCalledExactlyOnceWith({
    type: "post",
    id: expect.not.stringMatching(/^original$/),
    text: "Ask @Review now please",
    edit: { id: original.id, token: "latest" },
    mentions: [member.id],
    inlineMentions: original.inlineMentions,
    attachments: original.attachments,
  });
  await expect.element(editor).toHaveTextContent("Unsent");
});

it("prevents sending a caption without its pending screenshot until the image is removed", async () => {
  const member = makeThreadFixture();
  const environmentId = member.environmentId;
  const send = vi.fn<(_action: GroupChatInput["action"]) => Promise<void>>(async () => {});
  await using screen = await render(
    <GroupComposer
      room={{ threadId: member.id }}
      environmentId={environmentId}
      names={new Map()}
      members={[member]}
      editorRef={createRef<ComposerPromptEditorHandle>()}
      send={send}
    />,
  );
  const editor = screen.getByRole("textbox", { name: "Message" });
  const button = screen.getByRole("button", { name: "Send message" });
  const clipboardData = new DataTransfer();
  const canvas = new OffscreenCanvas(4, 4);
  canvas.getContext("2d")?.fillRect(0, 0, 4, 4);
  const png = await canvas.convertToBlob();
  clipboardData.items.add(new File([png], "screen.png", { type: "image/png" }));
  await userEvent.type(editor, "Check this");
  await expect.element(button).toBeEnabled();
  await act(async () => {
    const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
    editor.element().dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
  });
  const preview = screen.getByRole("button", { name: "Preview screen.png" });
  await expect.element(preview).toBeEnabled();
  await expect.element(button).toBeDisabled();
  await userEvent.keyboard("{Enter}");
  expect(send).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Remove screen.png" }));
  await expect.element(preview).not.toBeInTheDocument();
  await expect.element(button).toBeEnabled();
  await userEvent.click(button);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "post", text: "Check this" }));
});

it("waits for group reasoning before posting and counts mention offsets without the command", async () => {
  const group = { id: "review", name: "Review" };
  const reviewer = { ...makeThreadFixture({ title: "Finn" }), group };
  const ready = Promise.withResolvers<void>();
  const apply = vi.fn((level: string) =>
    level === "persistent" ? ready.promise : Promise.resolve(),
  );
  const send = vi.fn(async () => {});
  await using screen = await render(
    <GroupComposer
      room={{ groupId: group.id }}
      environmentId={reviewer.environmentId}
      names={new Map([[reviewer.id, reviewer.title]])}
      members={[reviewer]}
      editorRef={createRef<ComposerPromptEditorHandle>()}
      applyReasoning={apply}
      send={send}
    />,
  );
  const editor = screen.getByRole("textbox", { name: "Message" });
  await userEvent.type(editor, "/set-reasoning:med");
  await userEvent.keyboard("{Enter}");
  expect(apply).toHaveBeenCalledWith("medium");
  expect(send).not.toHaveBeenCalled();
  await userEvent.type(editor, "/set-reasoning:prst Ask @fin");
  await userEvent.keyboard("{Enter}now{Enter}");
  expect(apply).toHaveBeenLastCalledWith("persistent");
  expect(send).not.toHaveBeenCalled();
  await act(async () => ready.resolve());
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      text: "Ask @Finn now",
      mentions: [reviewer.id],
      inlineMentions: [{ start: 4, end: 9, threadId: reviewer.id }],
    }),
  );
});

it("sends only the inline mentions still in the editor after editing mid-sentence", async () => {
  const group = { id: "demo", name: "Demo" };
  const reviewer = { ...makeThreadFixture({ title: "Review Team" }), group };
  const writer = { ...makeThreadFixture({ id: ThreadId.make("writer"), title: "Writer" }), group };
  const members = [reviewer, writer];
  const send = vi.fn<(_action: GroupChatInput["action"]) => Promise<void>>(async () => {});
  await using screen = await render(
    <GroupComposer
      room={{ groupId: group.id }}
      environmentId={reviewer.environmentId}
      names={new Map(members.map((thread) => [thread.id, thread.title]))}
      members={members}
      editorRef={createRef<ComposerPromptEditorHandle>()}
      send={send}
    />,
  );
  const editor = screen.getByRole("textbox", { name: "Message" });
  await userEvent.type(editor, "Ask now");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}@rev{Enter}");
  await expect.element(editor).toHaveTextContent("Ask @Review Team now");
  await userEvent.keyboard("@wri{Enter}");
  await expect.element(editor).toHaveTextContent("Ask @Review Team @Writer now");
  await userEvent.keyboard("{Backspace}{Backspace}");
  await expect.element(editor).toHaveTextContent("Ask @Review Team now");
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      text: "Ask @Review Team now",
      mentions: [reviewer.id],
      inlineMentions: [{ start: 4, end: 16, threadId: reviewer.id }],
    }),
  );

  await userEvent.type(editor, "Hi @all please ask @rev{Enter}first");
  await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  const sent = send.mock.calls[1]?.[0];
  if (sent?.type !== "post") throw new Error("Expected a group post");
  expect(sent.mentions).toBe("all");
  expect(sent.text).toBe("Hi @all please ask @Review Team first");
  expect(sent.inlineMentions).toEqual([
    { start: 3, end: 7, threadId: null },
    { start: 19, end: 31, threadId: reviewer.id },
  ]);
  const open = vi.fn();
  await screen.rerender(
    <ConversationMessage
      environmentId={reviewer.environmentId}
      message={{
        id: sent.id,
        text: sent.text,
        inlineMentions: sent.inlineMentions,
        seq: 1,
        at: 0,
        author: { title: "You", threadId: null },
        mentions: [],
        mentionAll: true,
        reactions: [],
        undelivered: [],
      }}
      sender={undefined}
      names={new Map()}
      group
      onOpen={open}
      react={vi.fn()}
      onReply={vi.fn()}
      onPrivate={vi.fn()}
      onForward={vi.fn()}
      onJump={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "@Review Team" }));
  expect(screen.getByRole("article").element().textContent).toContain(sent.text);
  expect(open).toHaveBeenCalledWith(reviewer.id);
});
it("gives a group diagram room and keeps its caption and plan interactive", async () => {
  const { environmentId } = makeThreadFixture();

  const writer = ThreadId.make("writer");
  const message: GroupChatMessage = {
    id: "diagram",
    seq: 1,
    at: Date.UTC(2026, 11, 22, 9),
    author: { threadId: writer, title: "Studio" },
    text: [
      "**What happens when you create a file?**",
      "",
      "```mermaid",
      "flowchart LR",
      " A[Choose folder] --> B[Name inline]",
      " B -->|Enter| C{Exists?}",
      " C -->|No| D[Open in Code]",
      " C -->|Yes| E[Keep existing file]",
      " B -->|Esc| F[Cancel]",
      "```",
    ].join("\n"),
    mentions: [],
    undelivered: [],
    reactions: [],
    output: {
      kind: "plan",
      markdown:
        "# Explorer checks\n\n- Create a file inside the selected folder.\n- Cancel with Escape and confirm nothing was written.\n- Try an existing name and verify the original survives.",
    },
  };
  const row = (post: GroupChatMessage, width: number) => (
    <div style={{ width, padding: 16 }} className="bg-background text-foreground">
      <ConversationMessage
        environmentId={environmentId}
        message={post}
        sender={undefined}
        names={new Map([[writer, "Studio"]])}
        group
        onOpen={vi.fn()}
        react={vi.fn()}
        onReply={vi.fn()}
        onPrivate={vi.fn()}
        onForward={vi.fn()}
        onJump={vi.fn()}
      />
    </div>
  );
  await using screen = await render(row(message, 880));
  await expect
    .element(screen.getByRole("button", { name: "Expand diagram" }), { timeout: 15000 })
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Plan actions" })).toBeVisible();
  const caption = screen.container.querySelector(".conversation-bubble")!;
  const output = screen.container.querySelector("[data-group-output]")!;
  expect(output.closest(".conversation-bubble")).toBeNull();
  expect(caption.clientWidth).toBeGreaterThan(740);
  expect(output.clientWidth).toBeGreaterThan(740);
  await screen.rerender(row({ ...message, text: "```markdown\n# Explorer preview\n```" }, 360));
  await screen.getByRole("button", { name: "Show rendered markdown" }).click();
  await expect.element(screen.getByRole("heading", { name: "Explorer preview" })).toBeVisible();
  const article = screen.getByRole("article").element();
  expect(article.scrollWidth).toBeLessThanOrEqual(article.clientWidth + 1);
});
