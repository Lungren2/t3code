import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@t3tools/contracts/ipc";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  threadNamingChange,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it("binds naming actions to the reviewed revision and hides them without access or host support", () => {
    const titlePolicy = {
      mode: "suggested",
      revision: 7,
      suggestion: "Chat UI",
      undoTitle: "Layout",
      activity: "Reviewing receipts",
    } as const;
    for (const build of [buildThreadActionMenuItems, buildSidebarThreadMenuItems]) {
      const input = { ...baseState, confirmsDelete: true, grouped: true, titlePolicy };
      const options = build(input).find((item) => item.id === "thread-naming")?.children;
      expect(options?.filter((option) => option.checked).map((option) => option.id)).toEqual([
        "naming:suggested",
      ]);
      expect(options?.map((option) => option.id)).toEqual([
        "naming:automatic",
        "naming:suggested",
        "naming:fixed",
        "naming:accept",
        "naming:decline",
        "naming:undo",
        "naming:clearActivity",
      ]);
      for (const scope of [
        { ...input, grouped: false },
        { ...baseState, confirmsDelete: true, titlePolicy },
      ]) {
        const remaining = build(scope).find((item) => item.id === "thread-naming")?.children;
        expect(remaining?.map((option) => option.id)).toEqual([
          "naming:decline",
          "naming:undo",
          "naming:clearActivity",
        ]);
      }
      expect(
        build({ ...input, canOperate: false }).some((item) => item.id === "thread-naming"),
      ).toBe(false);
      expect(
        build({ ...input, titlePolicy: undefined }).some((item) => item.id === "thread-naming"),
      ).toBe(false);
    }
    expect(threadNamingChange("naming:accept", titlePolicy)).toEqual({
      action: "accept",
      expectedRevision: 7,
    });
    expect(threadNamingChange("naming:fixed", titlePolicy)).toEqual({
      action: "mode",
      mode: "fixed",
      expectedRevision: 7,
    });
    expect(threadNamingChange("naming:undo", { mode: "fixed", revision: 8 })).toBeNull();
  });

  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it("keeps guest sharing, copying and triage open to read-only clients", () => {
    const items = buildSidebarThreadMenuItems({
      ...baseState,
      canOperate: false,
      canTriage: true,
      grouped: false,
      branch: "main",
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canMoveWorkspace: true,
      confirmsDelete: true,
    });
    const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
      list.flatMap((item) => [
        ...(item.disabled ? [item.id] : []),
        ...disabled(item.children ?? []),
      ]);
    expect(disabled(items)).toEqual([
      "pin",
      "rename",
      "regenerate-title",
      "organize",
      "group",
      "move-workspace",
      "continue-elsewhere",
      "archive",
      "delete",
    ]);
  });
});
