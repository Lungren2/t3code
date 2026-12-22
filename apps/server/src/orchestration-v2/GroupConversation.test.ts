import { expect, it } from "vite-plus/test";
import { groupConversation } from "./GroupConversation.ts";

const owner = {
  human: true,
  pinned: true,
  reply: false,
  handoff: false,
  shared: false,
  ping: false,
};

it("uses the address instead of guessing from keywords", () => {
  const ping = groupConversation({ ...owner, ping: true });
  expect(ping).toContain("open point");
  expect(ping).not.toContain("first meaningful choice");
  expect(groupConversation(owner)).toContain("No pitch for routine fixes");
});

it("gives the owner and a peer different jobs on the same open question", () => {
  const request = { ...owner, shared: true };
  const lead = groupConversation(request);
  const peer = groupConversation({ ...request, pinned: false });
  expect(lead).toContain("first meaningful choice HERE");
  expect(peer).not.toContain("first meaningful choice");
  expect(peer).toContain("a distinct insight");
  for (const prompt of [lead, peer, groupConversation({ ...request, human: false })]) {
    expect(prompt).toContain("original messageId");
    expect(prompt).toContain("Read the result before composing");
    expect(prompt).toContain("why it mattered");
  }
  expect(groupConversation(owner)).not.toContain("Read the result before composing");
});
