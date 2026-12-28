import { ThreadId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { it, expect, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { makeThreadFixture } from "../../test-fixtures";
import { SidebarWand } from "./SidebarWand";
import { proposal, protectedThread } from "./wandProposal";
import "~/index.css";

it("lets the user correct a proposal without writing to the workspace", async () => {
  const threads = ["Conversation motion", "Group replies", "Windows signing", "Remote sync"].map(
    (title, i) => makeThreadFixture({ id: ThreadId.make("thread-" + i), title }),
  );
  const first = threads[0]!;
  const project = {
    id: first.projectId,
    environmentId: first.environmentId,
    title: "Cove",
  } as EnvironmentProject;
  const existing = { name: "Messaging", id: "chat", icon: { kind: "emoji", emoji: "💬" } } as const;
  const done = {
    ...threads[2]!,
    latestRun: {
      status: "completed" as const,
      runId: null,
      startedAt: null,
      completedAt: null,
      requestedAt: null,
      assistantMessageId: null,
    },
  };
  const sample = [
    first,
    { ...threads[1]!, group: existing },
    done,
    threads[3]!,
  ] as unknown as Parameters<typeof proposal>[1];
  const plan = proposal(
    JSON.stringify([
      { id: first.id, group: "Messaging", why: "Related work" },
      { id: done.id, settle: true, why: "Published" },
      { title: "Pairing flow", group: "Cove Remote", icon: "📡", why: "New work" },
      { id: threads[3]!.id, group: "Cove Remote", why: "Related work" },
    ]),
    sample,
    [existing],
  );
  expect(protectedThread({ ...sample[0]!, hasPendingApprovals: true })).toBe(true);
  expect(() =>
    proposal('[{"id":"unknown","group":"Messaging","why":"wrong"}]', sample, [existing]),
  ).toThrow();
  const close = vi.fn(),
    settle = vi.fn();
  await page.viewport(380, 800);
  document.documentElement.classList.add("dark");
  await using screen = await render(
    <div
      className="bg-sidebar text-sidebar-foreground p-2"
      style={{ width: 370, minHeight: 760 }}
      data-testid="preview"
    >
      <SidebarWand
        request={{
          project,
          positions: new Map(),
          initial: { abort: new AbortController(), result: Promise.resolve(plan) },
        }}
        projects={[project, { ...project, id: ProjectId.make("other"), title: "Codex Fork" }]}
        threads={sample}
        settle={settle}
        close={close}
      />
    </div>,
  );
  await expect.element(screen.getByText("Pairing flow")).toBeVisible();

  expect(screen.container.querySelector("details,select,input[type=checkbox]")).toBeNull();
  await screen.getByRole("button", { name: "Create new threads in: Cove" }).click();
  await page.getByRole("menuitem", { name: "Codex Fork" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Create new threads in: Codex Fork" }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Conversation motion" }).click();
  await page.getByRole("menuitem", { name: "Ungrouped" }).click();
  await expect
    .element(screen.getByRole("button", { name: /Apply/ }))
    .toHaveTextContent("Apply · 3");
  const pairing = screen.getByRole("checkbox", { name: "Pairing flow" });
  await userEvent.dragAndDrop(pairing, screen.getByRole("checkbox", { name: "Group replies" }));
  await expect.poll(() => pairing.element().closest("section")?.textContent).toContain("Messaging");
  await screen.getByRole("button", { name: "Discard" }).click();
  expect(close).toHaveBeenCalledOnce();
  expect(settle).not.toHaveBeenCalled();
});
