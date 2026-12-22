import { arrive } from "../messageMotion";
import { animate } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { spring } from "~/lib/springs";
import type { TimelineEntry } from "../../session-logic";
import type { TimelineLatestRun, MessagesTimelineRow } from "./MessagesTimeline.logic";

interface ActivitySnapshot {
  identity: string;
  running: boolean;
  runId: string | undefined;
  entryId: string | undefined;
  createdAt: string | undefined;
  status: string | undefined;
  approvals: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
}

// LegendList recycles both headers and detail rows. Animate committed changes to the
// live tail, never the act of mounting a row or changes to its streamed text.
export function useTimelineWorkMotion({
  viewport,
  identity,
  rows,
  lastEntry,
  latestRun,
  isWorking,
  approvals,
  expanded,
}: {
  viewport: HTMLElement | null;
  identity: string;
  rows: readonly MessagesTimelineRow[];
  lastEntry: TimelineEntry | undefined;
  latestRun: TimelineLatestRun | null;
  isWorking: boolean;
  approvals: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
}) {
  const previous = useRef<ActivitySnapshot | null>(null);
  const running = isWorking && !latestRun?.turnEnded;
  const runId = latestRun?.runId;
  const entryId = lastEntry?.id;
  const createdAt = lastEntry?.createdAt;
  const status = lastEntry?.kind === "work" ? lastEntry.entry.toolLifecycleStatus : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- play changes on the committed rows after LegendList positions its recycled containers
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = viewport
      ? { identity, running, runId, entryId, createdAt, status, approvals, expanded }
      : null;
    const view = viewport?.ownerDocument.defaultView;
    if (!view || !viewport || !before || before.identity !== identity) return;

    const resolved =
      before.approvals.size > 0 && [...before.approvals].some((id) => !approvals.has(id));
    const finished = before.running && !running && before.runId === runId && runId;
    const settled = status !== before.status && entryId === before.entryId;
    const newStep =
      entryId !== before.entryId &&
      (lastEntry?.kind === "work" ||
        (lastEntry?.kind === "event" && lastEntry.projectedItem.item.type === "subagent"));
    const activity =
      resolved || (running && (newStep || settled || !before.running || runId !== before.runId));
    const arrival =
      (lastEntry?.kind === "sent-message" ||
        (lastEntry?.kind === "message" && lastEntry.message.role !== "system")) &&
      entryId !== before.entryId &&
      (!before.createdAt || lastEntry.createdAt >= before.createdAt);
    if (!arrival && !finished && !activity && expanded === before.expanded) return;

    const targets = new Map<string, "step" | "settle" | "reveal" | "close" | "footer">();
    if (expanded !== before.expanded) {
      for (const id of expanded) {
        if (!before.expanded.has(id)) targets.set(`${id}:details`, "reveal");
      }
      for (const id of before.expanded) {
        if (expanded.has(id)) continue;
        const header = rows.findLast((row) => "groupId" in row && row.groupId === id);
        if (header) targets.set(header.id, "close");
      }
    }
    if (finished) {
      targets.set(`turn-fold:${runId}`, "reveal");
      const footer = rows.findLast(
        (row) =>
          (row.kind === "assistant-meta" || (row.kind === "message" && row.showAssistantMeta)) &&
          row.message.runId === runId,
      );
      if (footer) targets.set(footer.id, "footer");
    } else if (activity) {
      const row = rows.findLast(
        (candidate) =>
          candidate.kind === "work-live" ||
          candidate.kind === "thinking" ||
          ((candidate.kind === "work" || candidate.kind === "event") && candidate.id === entryId) ||
          (candidate.kind === "work-toggle" && candidate.runId === runId) ||
          candidate.kind === "working",
      );
      if (row) targets.set(row.id, settled || resolved ? "settle" : "step");
    }
    if (arrival) {
      const id = lastEntry.id;
      const row = rows.findLast((candidate) => candidate.id === id);
      if (row) {
        const mine = row.kind === "message" && row.message.role === "user";
        const continued =
          (row.kind === "message" && row.groupedWithPrevious === true) ||
          (row.kind === "sent-message" && rows[rows.length - 2]?.kind === "sent-message");
        const play = () => {
          const node = viewport.querySelector<HTMLElement>(
            `[data-timeline-row-id="${CSS.escape(id)}"]`,
          );
          if (!node || previous.current?.identity !== identity) return false;
          arrive(node, mine, continued);
          return true;
        };
        // Legend can commit a recycled row after the parent layout effect.
        // Observe that commit before paint, never replay a row scrolled into view later.
        if (!play()) {
          const observer = new MutationObserver(() => {
            if (play()) observer.disconnect();
          });
          observer.observe(viewport, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["data-timeline-row-id"],
          });
          view.requestAnimationFrame(() => observer.disconnect());
        }
      }
    }
    if (!targets.size) return;
    view.requestAnimationFrame(() => {
      if (
        !viewport.isConnected ||
        previous.current?.identity !== identity ||
        viewport.ownerDocument.hidden
      )
        return;
      const reduced = view.matchMedia("(prefers-reduced-motion: reduce)").matches;
      for (const [id, change] of targets) {
        const selector = `[data-timeline-row-id="${CSS.escape(id)}"]`;
        const node = viewport.querySelector<HTMLElement>(
          change === "footer" ? `${selector} [data-assistant-meta]` : selector,
        );
        if (!node) continue;
        const reveal = change === "reveal";
        const transition = reveal
          ? spring.slow
          : change === "close"
            ? spring.moderate.exit
            : change === "step"
              ? spring.moderate
              : spring.fast;
        void animate(
          node,
          {
            opacity: [reveal ? 0 : 0.35, 1],
            ...(reduced ? {} : { y: [reveal ? -14 : change === "step" ? 10 : 2, 0] }),
          },
          transition,
        );
      }
    });
  }, [
    viewport,
    identity,
    running,
    runId,
    entryId,
    createdAt,
    status,
    approvals,
    expanded,
    rows,
    lastEntry,
  ]);
}
