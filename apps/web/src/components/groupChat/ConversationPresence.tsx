import {
  type EnvironmentThreadShell,
  resolveThreadConnectionStatus,
} from "@t3tools/client-runtime/state/models";
import { THREAD_STATUS_TEXT } from "@t3tools/client-runtime/state/thread-activity-announcement";
import type { RunId, ThreadId } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, CircleHelpIcon, ClockIcon, ShieldAlertIcon, XIcon } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, usePresenceData } from "motion/react";
import { spring } from "~/lib/springs";
import {
  resolveBackgroundThreadRequest,
  resolveBackgroundThreadRunStatus,
} from "../backgroundThreadAnnouncement";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { GroupAvatar } from "./GroupAvatar";

const states = {
  approval: {
    label: THREAD_STATUS_TEXT.approval,
    icon: ShieldAlertIcon,
    color: "bg-amber-500 text-black",
    priority: 0,
  },
  input: {
    label: THREAD_STATUS_TEXT.input,
    icon: CircleHelpIcon,
    color: "bg-indigo-600 text-white",
    priority: 0,
  },
  waiting: {
    label: msg("Waiting"),
    icon: ClockIcon,
    color: "bg-muted text-foreground",
    priority: 1,
  },
  working: { label: THREAD_STATUS_TEXT.working, icon: null, color: "", priority: 2 },
  done: {
    label: THREAD_STATUS_TEXT.done,
    icon: CheckIcon,
    color: "bg-emerald-600 text-white",
    priority: 3,
  },
  failed: {
    label: THREAD_STATUS_TEXT.failed,
    icon: XIcon,
    color: "bg-red-600 text-white",
    priority: 3,
  },
};

type Members = ReadonlyMap<ThreadId, EnvironmentThreadShell>;
type Responder = { threadId: ThreadId; runId: RunId };
type Presence = Responder & { name: string; status: keyof typeof states };

export function conversationPresence(members: Members, responses: readonly Responder[] = []) {
  const active = new Map<ThreadId, Presence>();
  for (const response of responses) {
    const member = members.get(response.threadId);
    // A handling signal belongs to one accepted run, not every task this member starts.
    if (
      !member ||
      member.runtime?.activeRunId !== response.runId ||
      (member.runtime.status !== "running" && member.runtime.status !== "waiting") ||
      resolveThreadConnectionStatus(member)
    )
      continue;
    const { request } = resolveBackgroundThreadRequest(member);
    const waiting = member.blockedOnThreadWait || member.runtime.status === "waiting";
    active.set(member.id, {
      ...response,
      name: member.dmName ?? member.title,
      status: request ?? (waiting ? "waiting" : "working"),
    });
  }
  return active;
}

function ResponseDots() {
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center gap-1">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-1 rounded-full bg-current motion-safe:animate-typing-dot"
          style={{ animationDelay: `${i * 145}ms` }}
        />
      ))}
    </span>
  );
}

function StatusBadge({ status }: { status: Presence["status"] }) {
  const { icon: Icon, color } = states[status];
  return (
    <AnimatePresence initial={false}>
      {Icon && (
        <motion.span
          key={status}
          className={`absolute -start-0.5 -bottom-0.5 flex size-4 items-center justify-center rounded-full ring-1 ring-background ${color}`}
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={spring.fast}
          exit={{ opacity: 0, transition: spring.fast.exit }}
        >
          <Icon className="size-3" strokeWidth={2.5} />
        </motion.span>
      )}
    </AnimatePresence>
  );
}

export function MemberActivity({ responder }: { responder: Presence }) {
  const m = useMessages();
  const state = states[responder.status];
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      {state.icon ? <state.icon className="size-3.5" /> : <ResponseDots />}
      <span className={state.icon ? undefined : "sr-only"}>{m(state.label)}</span>
    </span>
  );
}

function ResponderAvatar({ responder }: { responder: Presence }) {
  const present = useIsPresent();
  const members = usePresenceData() as Members;
  const m = useMessages();
  const member = members.get(responder.threadId);
  // Leaving the visible stack (overflow, reconnect, or cancellation) isn't success.
  const result =
    !present && member?.latestRun?.runId === responder.runId
      ? resolveBackgroundThreadRunStatus(member)
      : null;
  const status =
    result === "completed" ? "done" : result === "failed" ? "failed" : responder.status;
  return (
    <motion.span
      layout="position"
      className="relative flex"
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={spring.moderate}
      exit={{
        opacity: 0,
        scale: 0.85,
        transition: {
          ...spring.moderate.exit,
          delay: status === "done" || status === "failed" ? spring.slow.duration : 0,
        },
      }}
    >
      <Tooltip>
        <TooltipTrigger render={<span />} className="relative flex">
          <GroupAvatar id={responder.threadId} compact />
          <StatusBadge status={status} />
        </TooltipTrigger>
        <TooltipPopup side="bottom">
          {responder.name} · {m(states[status].label)}
        </TooltipPopup>
      </Tooltip>
    </motion.span>
  );
}

export function TypingSummary({
  working,
  compact = false,
}: {
  working: readonly Presence[];
  compact?: boolean;
}) {
  const gt = useGT();
  const names = working.map((item) => item.name).join(", ");
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        className="flex min-w-0 items-center gap-1.5 text-xs font-medium"
      >
        <span dir="auto" className="truncate">
          {working[0]?.name}
        </span>
        <span className="shrink-0 tabular-nums">
          {working.length > 1 && "+" + (working.length - 1)}
          <span className={compact ? "sr-only" : undefined}>
            {working.length > 1 ? " · " : ""}
            {gt`working`}
          </span>
        </span>
        <ResponseDots />
      </TooltipTrigger>
      <TooltipPopup>{names}</TooltipPopup>
    </Tooltip>
  );
}

export function typingMembers(active: ReadonlyMap<ThreadId, Presence>) {
  return Array.from(active.values()).filter((item) => item.status === "working");
}

export function ConversationPresence({
  ordered,
  members,
}: {
  ordered: readonly Presence[];
  members: Members;
}) {
  const m = useMessages();

  const activity = ordered
    .map(({ name, status }) => `${name}: ${m(states[status].label)}`)
    .join(", ");
  return (
    <>
      <div role="status" aria-atomic="true" className="sr-only">
        {activity}
      </div>
      {ordered.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring.moderate}
          aria-hidden="true"
          className="mt-auto flex w-fit max-w-full items-center gap-3 self-start rounded-3xl rounded-ss-lg bg-group-incoming p-1.5 pe-4 text-group-ink shadow-sm"
        >
          <div className="flex -space-x-2">
            <AnimatePresence initial={false} custom={members}>
              {ordered.slice(0, 3).map((responder) => (
                <ResponderAvatar key={responder.runId} responder={responder} />
              ))}
            </AnimatePresence>
          </div>
          <TypingSummary working={ordered} />
        </motion.div>
      )}
    </>
  );
}
