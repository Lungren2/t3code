import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { CoveRemoteSettings } from "./CoveRemoteSettings";
import { coveDeviceStore } from "../../connection/coveClient";
import { coveMessages, selectedCoveShare, transcriptFile } from "./coveTranscript";

it("omits unchecked thread metadata and keeps local links aligned with shared messages", () => {
  const subjects = [
    { title: "Private", repo: "private/secret" },
    { title: "Maps", repo: "demo/app" },
  ];
  const share = selectedCoveShare(subjects, [{ subject: 1, role: "user", text: "Map" }]);
  expect(share.indexes).toEqual([1]);
  expect(share.subjects).toEqual([subjects[1]]);
  expect(share.messages).toEqual([{ subject: 0, role: "user", text: "Map" }]);
});

it("exports only human conversation and isolates each group's thread in the draft", async () => {
  const ask = {
    type: "user_message",
    messageId: "ask",
    runId: "a",
    createdBy: "user",
    text: "Question",
    attachments: [{ name: "private" }],
  };
  const reply = { type: "assistant_message", runId: "a", status: "completed", text: "Answer" };
  const items = [
    ask,
    { type: "command", runId: "a", text: "private" },
    { ...reply, phase: "commentary", text: "private" },
    { ...reply, streaming: true, text: "private" },
    reply,
    { ...ask, messageId: "group-chat:1:2", runId: "b", text: "private" },
    { ...reply, runId: "b", text: "private" },
    { ...ask, createdBy: "system", runId: "c", text: "private" },
    { ...reply, runId: "c", text: "private" },
  ].map((item) => ({ visibility: "local", item })) as unknown as Parameters<typeof coveMessages>[0];
  const messages = coveMessages(items, 1);
  expect(messages).toEqual([
    { subject: 1, role: "user", text: "Question" },
    { subject: 1, role: "assistant", text: "Answer" },
  ]);
  const file = transcriptFile({ repo: "demo/app", title: "Maps" }, 1, [
    {
      author: "alice",
      revision: 1,
      text: "private",
      messages: [...messages, { subject: 0, role: "user", text: "private" }],
    },
  ]);
  const contents = await file.text();
  expect(contents).not.toContain("private");
  expect(contents).toContain("Answer");
  const noteOnly = transcriptFile({ repo: "demo/app", title: "Maps" }, 1, [], {
    author: "alice",
    revision: 2,
    text: "Continue at commit abc123",
    messages,
  });
  const approved = await noteOnly.text();
  expect(approved).toContain("Continue at commit abc123");
  expect(approved).not.toContain("Answer");
});

it("requires a new pairing code after editing the server address", async () => {
  await coveDeviceStore(null);
  await using screen = await render(<CoveRemoteSettings />);
  const address = screen.getByLabelText("Server address");
  const code = screen.getByLabelText("Pairing code");
  const pair = screen.getByRole("button", { name: "Pair device" });
  await address.fill("https://cove.example.org");
  await code.fill("temporary");
  await expect.element(pair).toBeEnabled();
  await address.fill("https://cove.example.com");
  await expect.element(code).toHaveValue("");
  await expect.element(pair).toBeDisabled();
});
