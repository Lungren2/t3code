import {
  GROUP_WORK_MAX_ITEMS,
  type GroupChatMessage,
  type GroupWork,
  type GroupWorkChange,
  type GroupWorkItem,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  ListChecksIcon,
  PinIcon,
  PlusIcon,
  LinkIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  CheckIcon,
  Settings2Icon,
  PauseIcon,
  PlayIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import { Collapsible, CollapsibleTrigger, CollapsiblePanel } from "../ui/collapsible";
import { Menu, MenuTrigger, MenuPopup, MenuItem, MenuSeparator } from "../ui/menu";
import { GroupAvatar } from "./GroupAvatar";
import { GroupPlan } from "./GroupPlan";
import {
  CoordinationEditor,
  GroupWorkEditor,
  activationStates,
  coordinationModes,
  workKinds,
  workStates,
} from "./GroupWorkEditor";
import type { useGroupWork } from "./useGroupWork";

type WorkControls = ReturnType<typeof useGroupWork>;
type Names = ReadonlyMap<ThreadId, string>;
type ItemActions = {
  names: Names;
  model: WorkControls;
  work: GroupWork;
  openThread: (id: ThreadId) => void;
  readSource: (id: string) => Promise<GroupChatMessage | undefined>;
};

function Coordinator({ work, model, names }: Pick<ItemActions, "work" | "model" | "names">) {
  const gt = useGT();
  const { coordinatorId, paused } = work;
  const pin = (threadId: ThreadId | null, pause = false) =>
    void model.save({ type: "coordinator", threadId, paused: pause });
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        <PinIcon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <T>Coordinator</T>
            {paused && (
              <Badge variant="warning">
                <T>Paused</T>
              </Badge>
            )}
          </p>
          <p className="truncate font-medium">
            {coordinatorId ? (names.get(coordinatorId) ?? <T>Former member</T>) : <T>Not pinned</T>}
          </p>
        </div>
      </div>
      {coordinatorId && names.has(coordinatorId) && (
        <Button
          size="xs"
          variant="outline"
          disabled={model.busy}
          aria-label={paused ? gt`Resume pinned coordinator` : gt`Pause pinned coordinator`}
          onClick={() => pin(coordinatorId, !paused)}
        >
          {paused ? <T>Resume</T> : <T>Pause</T>}
        </Button>
      )}
      <Menu>
        <MenuTrigger render={<Button size="xs" variant="outline" />} disabled={model.busy}>
          {coordinatorId ? <T>Change</T> : <T>Pin coordinator</T>}
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="end" className="max-h-72 max-w-72 overflow-auto">
          {Array.from(names, ([id, name]) => (
            <MenuItem key={id} disabled={id === coordinatorId} onClick={() => pin(id)}>
              <GroupAvatar badge id={id} />
              <span className="truncate">{name}</span>
              {id === coordinatorId && <CheckIcon />}
            </MenuItem>
          ))}
          {coordinatorId && (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => pin(null)}>
                <T>Remove coordinator</T>
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
    </div>
  );
}

function Coordination({ model }: { model: WorkControls }) {
  const gt = useGT();
  const m = useMessages();
  const { mode, paused, dailyLimit, maxParallel } = model.coordination;
  const pauseLabel = paused ? gt`Resume coordination` : gt`Pause coordination`;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-2">
      <div className="min-w-0 flex-1 basis-36">
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <T>Group automation</T>
          {paused && (
            <Badge variant="warning">
              <T>Paused</T>
            </Badge>
          )}
        </p>
        <p className="text-sm font-medium">
          {m(coordinationModes[mode])}
          {mode !== "passive" && (
            <span className="text-xs font-normal text-muted-foreground">
              {" · "}
              {gt`${{ dailyLimit }}/day · ${{ maxParallel }} at once`}
            </span>
          )}
        </p>
      </div>
      {mode !== "passive" && (
        <Button
          size="icon-xs"
          variant="outline"
          disabled={model.busy}
          aria-label={pauseLabel}
          title={pauseLabel}
          onClick={() => void model.setPaused(!paused)}
        >
          {paused ? <PlayIcon /> : <PauseIcon />}
        </Button>
      )}
      <Button
        size="xs"
        variant="outline"
        disabled={model.busy}
        aria-label={gt`Configure coordination`}
        onClick={() => model.show({ type: "coordination" })}
      >
        <Settings2Icon />
        <T>Configure</T>
      </Button>
      {paused && (
        <p className="basis-full text-xs text-muted-foreground">
          <T>New plans and runs are on hold. Active runs continue.</T>
        </p>
      )}
    </div>
  );
}

function WorkSource({ id, readSource }: { id: string; readSource: ItemActions["readSource"] }) {
  const [source, setSource] = useState<GroupChatMessage | null>();
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true);
    try {
      setSource((await readSource(id)) ?? null);
    } catch {
      setSource(null);
    } finally {
      setLoading(false);
    }
  };
  return source ? (
    <blockquote className="max-h-36 overflow-auto rounded-lg bg-muted/60 p-2 whitespace-pre-wrap wrap-anywhere">
      {source.text}
    </blockquote>
  ) : (
    <div className="flex flex-wrap items-center gap-2">
      <InlineButton disabled={loading} onClick={() => void load()}>
        <LinkIcon className="size-3.5" />
        <T>View source message</T>
      </InlineButton>
      {source === null && (
        <span role="status">
          <T>Message unavailable</T>
        </span>
      )}
    </div>
  );
}

const tones = {
  open: "secondary",
  working: "info",
  blocked: "error",
  ready: "info",
  accepted: "success",
  stale: "warning",
} as const;

function WorkRow({
  item,
  names,
  work,
  model,
  readSource,
  openThread,
}: ItemActions & { item: GroupWorkItem }) {
  const gt = useGT();
  const m = useMessages();
  const { ownerId, status, activation } = item;
  const owner = ownerId && names.get(ownerId);
  const dependencies = item.dependencies.map((id) => work.items.find((entry) => entry.id === id));
  const waiting = dependencies.some((dep) => dep?.status !== "accepted");
  const queued = activation?.state === "queued" || activation?.state === "deferred";
  const running = activation?.state === "starting" || activation?.state === "started";
  const proposed = work.requests?.some(
    (request) => request.state === "proposed" && request.itemIds?.includes(item.id),
  );
  const runnable =
    work.coordination &&
    work.coordination.mode !== "passive" &&
    !work.coordination.paused &&
    status === "open" &&
    (item.kind ?? "task") === "task" &&
    !queued &&
    !running &&
    !proposed;
  const accepted = status === "accepted";
  const [removeRevision, setRemoveRevision] = useState<number | null>(null);
  const dependent = work.items.find((entry) => entry.dependencies.includes(item.id));
  const confirmRemoval = async () => {
    if (queued || running || dependent || removeRevision !== item.revision) return;
    await model.save({ type: "remove", id: item.id });
    setRemoveRevision(null);
  };
  return (
    <Collapsible>
      <CollapsibleTrigger className="group/work block w-full">
        <span className="flex w-full items-center gap-2 rounded-md px-1 py-2 text-start text-sm transition-colors spring-fast hover:bg-accent group-focus-visible/work:ring-2 group-focus-visible/work:ring-inset group-focus-visible/work:ring-ring">
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform spring-fast group-data-panel-open/work:rotate-90" />
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-1.5">
            <span className="min-w-0 flex-1 basis-40">
              <span className="block font-medium wrap-anywhere">{item.title}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {m(workKinds[item.kind ?? "task"])} ·{" "}
                {owner || (ownerId ? <T>Former member</T> : <T>Unassigned</T>)}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              {activation && (!accepted || running) && (
                <span
                  className={
                    activation.state === "failed" || activation.state === "deferred"
                      ? "text-xs text-warning-foreground"
                      : "text-xs text-muted-foreground"
                  }
                >
                  {m(activationStates[activation.state])}
                </span>
              )}
              <Badge variant={tones[status]}>{m(workStates[status])}</Badge>
            </span>
          </span>
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel animate={false}>
        <div className="space-y-3 px-1 pb-4 ps-7 text-sm wrap-anywhere">
          {item.blocker && <p className="text-warning-foreground">{item.blocker}</p>}
          {activation?.reason && activation.reason !== item.blocker && (
            <p className="text-warning-foreground">{activation.reason}</p>
          )}
          {proposed && (
            <p className="text-xs text-muted-foreground">
              <T>Review the plan above to approve this task.</T>
            </p>
          )}
          {queued && (
            <p className="text-xs text-muted-foreground">
              <T>Cancel the queued run before editing or removing this item.</T>
            </p>
          )}
          {runnable && !owner && (
            <p className="text-xs text-muted-foreground">
              <T>Assign a current member to queue a run.</T>
            </p>
          )}
          {waiting && (runnable || queued) && (
            <p className="text-xs text-muted-foreground">
              <T>The run waits until all dependencies are accepted.</T>
            </p>
          )}
          {dependencies.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                <T>Depends on</T>
              </p>
              <ul>
                {dependencies.map((dep, index) => (
                  <li key={item.dependencies[index]}>
                    {dep ? (
                      <>
                        {dep.title} · {m(workStates[dep.status])}
                      </>
                    ) : (
                      <T>Unavailable</T>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {item.evidence.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                <T>Evidence</T>
              </p>
              <ul className="list-disc space-y-1 ps-4">
                {Array.from(new Set(item.evidence), (entry) => (
                  <li key={entry} className="whitespace-pre-wrap">
                    {entry}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {item.sourceMessageId && (
            <WorkSource
              key={item.sourceMessageId}
              id={item.sourceMessageId}
              readSource={readSource}
            />
          )}
          <div className="flex flex-wrap items-center gap-2">
            {runnable && owner && (
              <Button
                size="sm"
                disabled={model.busy}
                onClick={() =>
                  void model.save({ type: "activation", id: item.id, action: "queue" })
                }
              >
                {activation?.state === "failed" ? (
                  <T>Retry run</T>
                ) : activation?.state === "finished" ? (
                  <T>Queue another run</T>
                ) : (
                  <T>Approve and queue</T>
                )}
              </Button>
            )}
            {queued && (
              <Button
                size="sm"
                variant="outline"
                disabled={model.busy}
                onClick={() =>
                  void model.save({ type: "activation", id: item.id, action: "cancel" })
                }
              >
                <T>Cancel queued run</T>
              </Button>
            )}
            {status === "ready" && (
              <Button
                size="sm"
                disabled={model.busy || queued || waiting}
                onClick={() => void model.save({ type: "update", id: item.id, status: "accepted" })}
              >
                <CheckIcon />
                <T>Accept</T>
              </Button>
            )}
            {accepted ? (
              <Button
                size="sm"
                variant="outline"
                disabled={model.busy || queued}
                onClick={() => void model.save({ type: "update", id: item.id, status: "open" })}
              >
                <T>Reopen</T>
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={model.busy || queued}
                onClick={() => model.show({ type: "edit", item })}
              >
                <T>Edit work item</T>
              </Button>
            )}
            {ownerId && owner && (
              <Button
                size="sm"
                variant="ghost"
                disabled={model.busy}
                onClick={() => {
                  model.show(null);
                  openThread(ownerId);
                }}
              >
                <T>Open thread</T>
                <ArrowUpRightIcon />
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost-destructive"
              disabled={model.busy || !!dependent || queued || running}
              onClick={() => setRemoveRevision(item.revision)}
            >
              <T>Remove</T>
            </Button>
          </div>
          {dependent && (
            <p className="text-xs text-muted-foreground">{gt`Can’t remove this item while ${{ title: dependent.title }} depends on it.`}</p>
          )}
          {removeRevision === item.revision && !dependent && !queued && !running && (
            <div
              className="space-y-2 rounded-lg border border-destructive/30 p-3"
              role="group"
              aria-label={gt`Remove work item?`}
            >
              <p className="text-xs">{gt`This permanently removes “${{ title: item.title }}” and its evidence. Chat messages stay unchanged.`}</p>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={model.busy}
                  onClick={() => setRemoveRevision(null)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  size="xs"
                  variant="destructive"
                  disabled={model.busy}
                  onClick={() => void confirmRemoval()}
                >
                  <T>Remove item</T>
                </Button>
              </div>
            </div>
          )}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function summarize(work: GroupWork) {
  const items = work.items;
  const open = items.filter((item) => item.status !== "accepted");
  const attention = open.filter(
    (item) =>
      item.status === "ready" ||
      item.status === "stale" ||
      item.status === "blocked" ||
      item.activation?.state === "failed" ||
      item.activation?.state === "deferred" ||
      ((item.kind ?? "task") === "task" && !item.ownerId),
  );
  const plans =
    work.requests?.filter(
      (request) => request.state !== "approved" && request.state !== "dismissed",
    ) ?? [];
  const needsAttention =
    attention.length +
    plans.filter((plan) => plan.state === "proposed" || plan.state === "failed").length;
  return { items, open, attention, plans, needsAttention };
}

export function GroupWorkToggle({ work, model }: Pick<ItemActions, "work" | "model">) {
  const gt = useGT();
  const { items, open, needsAttention } = summarize(work);
  return (
    <Button
      variant={model.view ? "secondary" : "ghost-muted"}
      size="sm"
      aria-label={gt`Group work`}
      aria-expanded={!!model.view}
      disabled={model.busy}
      onClick={() => model.show(model.view ? null : { type: "list" })}
    >
      <ListChecksIcon />
      <span className="max-sm:hidden">
        <T>Work</T>
      </span>
      {(items.length > 0 || needsAttention > 0) && (
        <Badge variant={needsAttention ? "warning" : "secondary"}>
          {open.length || (needsAttention ? "!" : 0)}
        </Badge>
      )}
    </Button>
  );
}

export function GroupWorkPanel(props: ItemActions) {
  const gt = useGT();
  const { work, model, names } = props;
  const { view, show, busy, error } = model;
  const { items, open, attention, plans, needsAttention } = summarize(work);
  const list = () => show({ type: "list" });
  const submit = async (change: GroupWorkChange) => {
    if (await model.save(change)) list();
  };
  return (
    <section
      aria-busy={busy}
      aria-label={gt`Group work`}
      className="order-first flex h-[40%] min-h-0 shrink-0 flex-col border-b bg-background @3xl:order-last @3xl:h-full @3xl:w-[min(24rem,39%)] @3xl:border-s @3xl:border-b-0"
    >
      <div className="flex items-center gap-2 px-4 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">
            {view?.type === "coordination" ? (
              <T>Group coordination</T>
            ) : view?.type === "create" ? (
              <T>Create work item</T>
            ) : view?.type === "edit" ? (
              <T>Edit work item</T>
            ) : (
              <T>Group work</T>
            )}
          </h2>
          {view?.type === "list" && (
            <p className="text-xs text-muted-foreground">
              {items.length ? (
                gt`${{ accepted: items.length - open.length }} of ${{ total: items.length }} accepted · Needs attention: ${{ review: needsAttention }}`
              ) : needsAttention ? (
                gt`Needs attention: ${{ count: needsAttention }}`
              ) : (
                <T>Track tasks, decisions and constraints across conversations.</T>
              )}
            </p>
          )}
        </div>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          disabled={busy}
          aria-label={gt`Close`}
          onClick={() => show(null)}
        >
          <XIcon />
        </Button>
      </div>
      {error && (
        <div className="flex items-center gap-2 px-6 pb-3 text-sm text-destructive-foreground">
          <p role="alert" className="max-h-24 flex-1 overflow-auto wrap-anywhere">
            {error}
          </p>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void model.save()}>
            <T>Refresh</T>
          </Button>
        </div>
      )}
      {view?.type === "coordination" ? (
        <CoordinationEditor
          config={model.coordination}
          busy={busy}
          submit={(change) => void submit(change)}
          back={list}
        />
      ) : view && view.type !== "list" ? (
        <GroupWorkEditor
          key={view.type === "edit" ? view.item.id : (view.source?.id ?? "new")}
          work={work}
          names={names}
          busy={busy}
          item={view.type === "edit" ? view.item : undefined}
          source={view.type === "create" ? view.source : undefined}
          submit={(change) => void submit(change)}
          back={list}
        />
      ) : (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-4 pb-3">
          <Coordinator {...props} />
          {work.coordination && <Coordination model={model} />}
          {plans.length > 0 && (
            <div className="space-y-3 border-t pt-2">
              <h3 className="text-sm font-semibold">
                <T>Plans</T>
              </h3>
              {plans.map((request) => (
                <div key={request.sourceMessageId} className="space-y-1.5 text-xs">
                  <GroupPlan inPanel request={request} work={work} names={names} model={model} />
                  <WorkSource id={request.sourceMessageId} readSource={props.readSource} />
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 border-t pt-2">
            <h3 className="text-sm font-semibold">
              <T>Work items</T>
            </h3>
            <Button
              size="sm"
              disabled={busy || items.length >= GROUP_WORK_MAX_ITEMS}
              onClick={() => show({ type: "create" })}
            >
              <PlusIcon />
              <T>Add item</T>
            </Button>
          </div>
          {items.length ? (
            <div className="divide-y">
              {[
                ...attention,
                ...open.filter((item) => !attention.includes(item)),
                ...items.filter((item) => item.status === "accepted"),
              ].map((item) => (
                <WorkRow key={item.id} item={item} {...props} />
              ))}
            </div>
          ) : (
            <p className="py-4 text-center text-sm text-muted-foreground">
              <T>Add an item here or choose “Create work item” from a message.</T>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
