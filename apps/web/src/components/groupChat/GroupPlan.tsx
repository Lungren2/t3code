import type {
  GroupWork,
  GroupWorkChange,
  GroupWorkItem,
  GroupWorkRequest,
  ThreadId,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronRightIcon, ListTreeIcon, TriangleAlertIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { activationStates, workKinds, workStates } from "./GroupWorkEditor";
import type { useGroupWork } from "./useGroupWork";

type Decision = Extract<GroupWorkChange, { type: "reviewPlan" }>["action"];
const labels = {
  pending: msg("Planning queued"),
  planning: msg("Planning…"),
  proposed: msg("Review plan"),
  approved: msg("Approved plan"),
  dismissed: msg("Plan dismissed"),
  failed: msg("Planning failed"),
} satisfies Record<GroupWorkRequest["state"], string>;

type Names = ReadonlyMap<ThreadId, string>;

function PlanStep({ item, work, names }: { item: GroupWorkItem; work: GroupWork; names: Names }) {
  const m = useMessages();
  const gt = useGT();
  const kind = item.kind ?? "task";
  const activation = item.activation;
  const reason = item.blocker ?? (item.status === "accepted" ? null : activation?.reason);
  const dependencies = item.dependencies.map((id) => work.items.find((entry) => entry.id === id));
  const waiting = dependencies.some((dep) => dep?.status !== "accepted");
  return (
    <li className="space-y-0.5 py-2 text-xs wrap-anywhere">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <bdi className="font-medium text-foreground">{item.title}</bdi>
        <span className="text-muted-foreground">{m(workStates[item.status])}</span>
      </div>
      <p className="text-muted-foreground">
        {kind !== "task" && <>{m(workKinds[kind])} · </>}
        {item.ownerId ? (
          <bdi>{names.get(item.ownerId) ?? gt`Former member`}</bdi>
        ) : (
          <T>Unassigned</T>
        )}
        {activation && item.status !== "accepted" && (
          <> · {m(activationStates[activation.state])}</>
        )}
      </p>
      {dependencies.length > 0 && (
        <p className={waiting ? "text-warning-foreground" : "text-muted-foreground"}>
          {gt`Depends on: ${{ titles: dependencies.map((dep) => dep?.title ?? gt`Unavailable`).join(", ") }}`}
        </p>
      )}
      {reason && <p className="text-warning-foreground">{reason}</p>}
    </li>
  );
}

export function GroupPlan({
  request,
  work,
  model,
  names,
  inPanel = false,
}: {
  request: GroupWorkRequest;
  work: GroupWork;
  model: ReturnType<typeof useGroupWork>;
  names: Names;
  inPanel?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { state, sourceMessageId } = request;
  // Manual work can share the same source message. Only the planner's IDs are in scope.
  const items = (request.itemIds ?? []).flatMap(
    (id) => work.items.find((entry) => entry.id === id) ?? [],
  );
  const eligible = items.filter(
    (item) =>
      item.sourceMessageId === sourceMessageId &&
      (item.kind ?? "task") === "task" &&
      item.status === "open" &&
      item.ownerId &&
      (!item.activation ||
        item.activation.state === "failed" ||
        item.activation.state === "finished"),
  );
  const count = eligible.filter((item) => item.ownerId && names.has(item.ownerId)).length;
  const missingOwner = count !== eligible.length;
  const accepted = items.filter((item) => item.status === "accepted").length;
  const blocked = items.filter(
    (item) =>
      item.status === "blocked" ||
      item.status === "stale" ||
      (item.status !== "accepted" &&
        (item.activation?.state === "failed" || item.activation?.state === "deferred")),
  ).length;
  const { mode, paused } = model.coordination;
  const inactive = mode === "passive" || paused;
  const reviewable = state !== "approved" && state !== "dismissed";
  const error = !model.view && model.errorSource === sourceMessageId ? model.error : null;
  async function decide(action: Decision) {
    if (model.busy || decision) return;
    setDecision(action);
    await model.save({ type: "reviewPlan", sourceMessageId, action });
    setDecision(null);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reveal the controls on deliberate expansion, never on a background plan update.
  useLayoutEffect(() => {
    if (open && !inPanel) root.current?.scrollIntoView({ block: "nearest" });
  }, [open, inPanel]);
  return (
    <Collapsible ref={root} open={open} onOpenChange={setOpen} data-plan-source={sourceMessageId}>
      <div className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs">
        <CollapsibleTrigger className="group/plan block w-full">
          <span className="flex items-center gap-2 rounded-xl px-3 py-2 text-start text-xs transition-colors spring-fast hover:bg-accent group-focus-visible/plan:ring-2 group-focus-visible/plan:ring-inset group-focus-visible/plan:ring-ring">
            {blocked || state === "failed" ? (
              <TriangleAlertIcon className="size-4 shrink-0 text-warning-foreground" />
            ) : (
              <ListTreeIcon className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
              <span className="font-medium">{m(labels[state])}</span>
              <span className="text-muted-foreground tabular-nums">
                {blocked > 0
                  ? gt`Needs attention: ${{ count: blocked }}`
                  : state === "approved" && items.length > 0
                    ? gt`${{ accepted }} of ${{ total: items.length }} accepted`
                    : items.length > 0
                      ? gt`Steps: ${{ count: items.length }}`
                      : null}
              </span>
            </span>
            <ChevronRightIcon className="size-3.5 shrink-0 motion-safe:transition-transform spring-fast group-data-panel-open/plan:rotate-90" />
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel animate={false}>
          <div className="space-y-2 px-3 pb-3 text-xs">
            {request.reason && (
              <p className="wrap-anywhere text-muted-foreground">{request.reason}</p>
            )}
            {items.length > 0 && (
              <ol className="divide-y border-y">
                {items.map((item) => (
                  <PlanStep key={item.id} item={item} names={names} work={work} />
                ))}
              </ol>
            )}
            {reviewable && inactive && (
              <p className="text-warning-foreground">
                {paused ? <T>Coordination is paused.</T> : <T>Coordination is passive.</T>}
              </p>
            )}
            {state === "proposed" && (
              <p className="text-muted-foreground">
                {missingOwner ? (
                  <T>Reassign tasks owned by former members in Work before approving.</T>
                ) : count ? (
                  <T>
                    Only assigned open tasks will be queued. Dependencies must be accepted before
                    work starts.
                  </T>
                ) : (
                  <T>Assign an open task in Work before approving.</T>
                )}
              </p>
            )}
            {state === "proposed" && (
              <p className="text-muted-foreground">
                <T>Dismissing removes untouched proposals, not edited work.</T>
              </p>
            )}
            {error && (
              <p role="alert" className="wrap-anywhere text-destructive-foreground">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1.5" aria-busy={!!decision}>
              {state === "proposed" && (
                <Button
                  size="xs-multiline"
                  disabled={model.busy || inactive || !count || missingOwner}
                  onClick={() => void decide("approve")}
                >
                  <CheckIcon />
                  {decision === "approve" ? (
                    <T>Approving…</T>
                  ) : (
                    gt`Approve and queue (${{ count }})`
                  )}
                </Button>
              )}
              {state === "failed" && (
                <Button
                  size="xs"
                  disabled={model.busy || inactive}
                  onClick={() => void decide("retry")}
                >
                  {decision === "retry" ? <T>Retrying…</T> : <T>Retry planning</T>}
                </Button>
              )}
              {reviewable && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={model.busy}
                  onClick={() => void decide("dismiss")}
                >
                  {decision === "dismiss" ? <T>Dismissing…</T> : <T>Dismiss</T>}
                </Button>
              )}
              {!inPanel && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={model.busy}
                  onClick={() => model.show({ type: "list" })}
                >
                  <T>Open work</T>
                </Button>
              )}
            </div>
          </div>
        </CollapsiblePanel>
      </div>
    </Collapsible>
  );
}
