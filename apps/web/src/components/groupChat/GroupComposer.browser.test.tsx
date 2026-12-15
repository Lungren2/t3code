import { ThreadId, type GroupChatInput } from "@t3tools/contracts";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { ConversationMessage } from "./ConversationMessage";
import { GroupComposer } from "./GroupComposer";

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
