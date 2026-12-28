import { useAtomValue } from "@effect/atom-react";
import { type RunId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type TurnAccount } from "@t3tools/contracts/orchestrationV2";
import { inspectorHasDetail } from "./V2ItemInspector.logic";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { T, Var, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  ArrowDownIcon,
} from "lucide-react";
import { useState, type ComponentProps } from "react";
import { useIncrementalTimelineEntries } from "../../hooks/useIncrementalTimelineEntries";
import { useServerConfigs, useThreadVisibleTurnItems } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadEnvironment } from "../../state/threads";
import {
  workEntryDisplayIndicatesToolFailure,
  type WorkLogEntry as TimelineWorkEntry,
  type TimelineEntry,
} from "../../session-logic";
import { Button, InlineButton } from "../ui/button";
import { liveCommandTask, liveWorkEntryLabel } from "./MessagesTimeline.logic";
import { V2ItemInspector } from "./V2ItemInspector";
import { TurnExampleView } from "./TurnExampleView";

type Props = {
  thread: ScopedThreadRef;
  current: RunId | null;
  working: boolean;
  root: string | undefined;
} & Pick<ComponentProps<typeof V2ItemInspector>, "onOpenToolDiff" | "onImageExpand">;

export function ThreadActivity(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={gt`Activity`} data-thread-details-block="activity" className="px-2 py-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-8 w-full items-center justify-between rounded-lg px-2.5 text-xs font-medium text-foreground/90 hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {gt`Activity`}
        {open ? (
          <ChevronDownIcon aria-hidden className="size-3.5" />
        ) : (
          <ChevronRightIcon aria-hidden className="size-3.5" />
        )}
      </button>
      {open && <TurnReader {...props} />}
    </section>
  );
}

function runOf(entry: TimelineEntry) {
  switch (entry.kind) {
    case "work":
      return entry.entry.runId;
    case "event":
      return entry.projectedItem.item.runId;
    case "message":
      return entry.message.runId;
    default:
      return null;
  }
}

function TurnReader(props: Props) {
  const gt = useGT();
  const visibleTurnItems = useThreadVisibleTurnItems(props.thread);
  const entries = useIncrementalTimelineEntries(scopedThreadKey(props.thread), {
    visibleTurnItems,
    optimisticMessages: [],
  });
  const [selected, select] = useState<RunId | null>(null);
  const ids = Array.from(new Set(entries.map(runOf).filter((id): id is RunId => id != null)));
  const run = selected && ids.includes(selected) ? selected : ids.at(-1);
  const index = run ? ids.indexOf(run) : -1;
  const turn = entries.filter((entry) => runOf(entry) === run);
  const request = turn.find((entry) => entry.kind === "message" && entry.message.role === "user");
  const active =
    props.working && (run === props.current || (!props.current && index === ids.length - 1));
  return (
    <div className="space-y-2 px-2 pb-2 text-xs">
      <div className="flex min-w-0 items-center gap-0.5">
        <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere font-medium" dir="auto">
          {request?.kind === "message" ? request.message.text : gt`Activity`}
        </span>
        {ids.length > 1 && (
          <>
            <Button
              variant="ghost-muted"
              size="micro"
              aria-label={gt`Previous turn`}
              disabled={index <= 0}
              onClick={() => select(ids[index - 1] ?? null)}
            >
              <ChevronLeftIcon aria-hidden />
            </Button>
            <Button
              variant="ghost-muted"
              size="micro"
              aria-label={gt`Next turn`}
              disabled={index === ids.length - 1}
              onClick={() => select(ids[index + 1] ?? null)}
            >
              <ChevronRightIcon aria-hidden />
            </Button>
          </>
        )}
      </div>
      {run && !active && <Account key={`account:${run}`} thread={props.thread} run={run} />}
      <Steps key={run ?? "current"} {...props} turn={turn} active={active} />
    </div>
  );
}

function Account({ thread, run }: { thread: ScopedThreadRef; run: RunId }) {
  const { environmentId, threadId } = thread;
  const allowed = useAtomValue(orchestrationEnvironment.explainTurn.permissionAtom(environmentId));
  const capable = useServerConfigs().get(environmentId)?.environment.capabilities?.explainTurn;
  const explain = useOrchestrationCommand(orchestrationEnvironment.explainTurn, {
    reportFailure: false,
  });
  const [account, setAccount] = useState<TurnAccount | "pending" | "error" | null>(null);
  const gt = useGT();
  if (!allowed || !capable) return null;
  if (!account || typeof account === "string") {
    return (
      <div className="space-y-1">
        <Button
          size="xs"
          variant="outline"
          disabled={account === "pending"}
          onClick={async () => {
            setAccount("pending");
            const result = await explain({ environmentId, input: { threadId, runId: run } });
            setAccount(result._tag === "Success" ? result.value : "error");
          }}
        >
          {account === "pending" ? gt`Loading…` : gt`Explain turn`}
        </Button>
        {account === "error" && (
          <p role="alert" className="text-muted-foreground">
            <T>Could not explain this turn.</T>
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-2 leading-relaxed wrap-anywhere">
      <p className="whitespace-pre-wrap" dir="auto">
        {account.story}
      </p>
      {account.example && <TurnExampleView example={account.example} />}
      {!account.example && account.change && (
        <figure className="grid gap-1">
          <div className="rounded-lg bg-foreground/5 px-2.5 py-1.5">
            <div className="font-medium text-muted-foreground">
              <T>Before</T>
            </div>
            <p dir="auto">{account.change.before}</p>
          </div>
          <ArrowDownIcon className="ms-2 size-3.5 text-muted-foreground" aria-hidden />
          <div className="rounded-lg bg-info-foreground/10 px-2.5 py-1.5">
            <div className="font-medium text-info-foreground">
              <T>After</T>
            </div>
            <p dir="auto">{account.change.after}</p>
          </div>
        </figure>
      )}
    </div>
  );
}

function Steps(props: Props & { turn: readonly TimelineEntry[]; active: boolean }) {
  const { turn, thread, active } = props;
  const gt = useGT();
  const [limit, setLimit] = useState(12);
  const [failed, setFailed] = useState(false);
  const load = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const answer = turn.findLast(
    (entry) =>
      (entry.kind === "message" && entry.message.role === "assistant") ||
      (entry.kind === "work" && entry.entry.itemType === "approval_request"),
  );
  const steps = turn.filter(
    (entry) =>
      (entry.kind === "work" &&
        entry.entry.itemType !== "approval_request" &&
        entry.entry.itemType !== "user_input_request") ||
      entry.kind === "event" ||
      (entry.kind === "message" &&
        entry.message.role === "assistant" &&
        ((entry.projectedItem?.item.type === "assistant_message" &&
          entry.projectedItem.item.phase === "commentary") ||
          entry !== answer ||
          active)),
  );
  const anchor = steps.find(
    (entry) => entry.kind === "work" && entry.entry.projectedItem?.item.deferredWork,
  );
  const workAnchorId =
    anchor?.kind === "work" ? anchor.entry.projectedItem?.sourceItemId : undefined;
  const more = gt`Show more`;
  if (!steps.length)
    return active ? <span className="text-muted-foreground">{gt`Working`}</span> : null;
  return (
    <div className="space-y-1">
      {workAnchorId && (
        <InlineButton
          onClick={async () => {
            setFailed(false);
            const result = await load({
              environmentId: thread.environmentId,
              input: { threadId: thread.threadId, workAnchorId },
            });
            setFailed(result._tag === "Failure" || result.value._tag === "error");
          }}
        >
          {failed ? gt`Couldn't load work. Click to retry.` : more}
        </InlineButton>
      )}
      {steps
        .slice(-limit)
        .reverse()
        .map((entry) => {
          if (entry.kind === "message")
            return (
              <p
                key={entry.id}
                dir="auto"
                className="whitespace-pre-wrap py-1 leading-relaxed wrap-anywhere text-foreground/85"
              >
                {entry.message.text}
              </p>
            );
          if (entry.kind === "work") return <Step key={entry.id} entry={entry.entry} {...props} />;
          if (entry.kind === "event") {
            const item = entry.projectedItem.item;
            return item.title ? (
              <p key={entry.id} className="truncate text-muted-foreground">
                {item.title}
              </p>
            ) : null;
          }
          return null;
        })}
      {steps.length > limit && (
        <InlineButton onClick={() => setLimit(limit + 24)}>{more}</InlineButton>
      )}
    </div>
  );
}

function Step({
  entry,
  thread,
  root,
  onOpenToolDiff,
  onImageExpand,
}: Props & { entry: TimelineWorkEntry }) {
  const [open, setOpen] = useState(false);
  const m = useMessages();
  const gt = useGT();
  const failed = workEntryDisplayIndicatesToolFailure(entry);
  const source = entry.projectedItem;
  const label =
    entry.itemType === "reasoning"
      ? entry.toolLifecycleStatus === "completed"
        ? gt`Thought`
        : gt`Thinking`
      : liveWorkEntryLabel(entry, root, entry.toolLifecycleStatus === "inProgress", m);
  const clickable = source && inspectorHasDetail(source.item);
  return (
    <div className="min-w-0">
      <button
        type="button"
        disabled={!clickable}
        aria-expanded={clickable ? open : undefined}
        onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 items-start gap-1.5 rounded-md py-1 text-start leading-4 enabled:hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {failed ? (
          <CircleAlertIcon
            aria-label={gt`Tool call failed`}
            className="size-3.5 shrink-0 text-destructive-foreground"
          />
        ) : entry.toolLifecycleStatus === "completed" ? (
          <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success-foreground" />
        ) : (
          <span className="mt-1 mx-1 size-1.5 shrink-0 rounded-full bg-info-foreground" />
        )}
        <span className="min-w-0 flex-1 wrap-anywhere">
          <CurrentTask entry={entry} fallback={label} />
        </span>
        <WorkOutcome entry={entry} />
        {clickable &&
          (open ? (
            <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
          ) : (
            <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
          ))}
      </button>
      {open && source && (
        <V2ItemInspector
          projectedItem={source}
          environmentId={thread.environmentId}
          workspaceRoot={root}
          rowLabel={label}
          cwd={root}
          onOpenToolDiff={onOpenToolDiff}
          onImageExpand={onImageExpand}
        />
      )}
    </div>
  );
}
function WorkOutcome({ entry }: { entry: TimelineWorkEntry }) {
  const item = entry.structuredPayload;
  if (item?.type !== "command_execution") return null;
  if (item.exitCode !== undefined && item.exitCode !== 0)
    return (
      <span className="shrink-0 font-mono text-xs text-destructive-foreground">
        <T>
          exit <Var>{item.exitCode}</Var>
        </T>
      </span>
    );
  return null;
}

function CurrentTask({ entry, fallback }: { entry: TimelineWorkEntry; fallback: string }) {
  const gt = useGT();
  const item = entry.structuredPayload;
  const task =
    item?.type === "command_execution" &&
    !item.description &&
    entry.toolLifecycleStatus === "inProgress"
      ? liveCommandTask(item.input)
      : null;
  if (!task) return fallback;
  const activity = () => {
    if (/^(?:rg|grep|git grep|Select-String)$/u.test(task)) return gt`Searching…`;
    if (/^(?:cat|Get-Content|head|tail)$/u.test(task)) return gt`Reading…`;
    if (task === "git diff") return gt`Reviewing changes`;
    if (/(?: test(?: run)?| pytest)$/u.test(task)) return gt`Running tests`;
    if (task.endsWith(" build")) return gt`Building the project`;
    if (/ (?:check|lint|typecheck)$/u.test(task)) return gt`Checking code`;
    return null;
  };
  const title = activity();
  if (!title) return fallback;
  return (
    <>
      {title}{" "}
      <span className="ms-1 font-mono text-xs font-normal text-muted-foreground">{task}</span>
    </>
  );
}
