import type {
  EnvironmentProject as Project,
  EnvironmentThreadShell as Thread,
} from "@t3tools/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  runAtomCommand,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  isListedThreadLineage,
  sameThreadGroup,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  UsersIcon,
  FolderIcon,
  CheckIcon,
  WandIcon,
  Undo2Icon,
  CheckCheckIcon,
  LoaderCircleIcon,
  ChevronDownIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import {
  readEnvironmentThreadGroupsEnabled,
  readThreadShells,
  readThreadShell,
} from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import type { useThreadActions } from "../../hooks/useThreadActions";
import { spring } from "../../lib/springs";
import { ThreadGroupIcon } from "../ProjectFavicon";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { Button } from "../ui/button";
import { WandSort, WandDragRow, WandSection, bucket } from "./WandSort";
import { changed, protectedThread, proposal, type Change } from "./wandProposal";

type Plan = ReturnType<typeof proposal>;
type Scope = Pick<Thread, "environmentId" | "projectId">;

const matches = (project: Project, t: Scope) =>
  t.environmentId === project.environmentId && t.projectId === project.id;
function visible(t: Thread) {
  return (
    !t.delegatedFrom &&
    isListedThreadLineage(t.lineage) &&
    !t.deletedAt &&
    !t.archivedAt &&
    !t.settledAt &&
    t.settledOverride !== "settled"
  );
}
function groupsOf(threads: readonly Thread[]) {
  return [
    ...new Map(threads.flatMap((t) => (t.group ? [[t.group.id, t.group] as const] : []))).values(),
  ];
}
async function generate(
  project: Project,
  instruction: string,
  signal: AbortSignal,
  projects: readonly Project[],
) {
  const environmentId = project.environmentId;
  const across = projects.length > 1;
  if (!readEnvironmentThreadGroupsEnabled(environmentId)) throw new Error();
  const scope = readThreadShells().filter((t) => projects.some((p) => matches(p, t)) && visible(t));
  const candidates = scope.filter((t) => !protectedThread(t));
  const result = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.organise,
    {
      environmentId,
      input: { projectId: project.id, threadIds: candidates.map((t) => t.id), instruction, across },
    },
    { signal },
  );
  if (result._tag !== "Success") throw squashAtomCommandFailure(result);
  return proposal(result.value.summary, candidates, groupsOf(scope), across);
}
export type WandRequest = {
  project: Project;
  initial: ReturnType<typeof request> | null;
  positions: Map<string, number>;
  scopeKey?: string;
};
function request(project: Project, text: string, projects: readonly Project[]) {
  const abort = new AbortController();
  const result = generate(project, text, abort.signal, projects).catch(() => null);
  return { abort, result };
}
export function WandButton({
  projects,
  current,
  disabled,
  start,
}: {
  projects: readonly Project[];
  current: Scope | null | undefined;
  disabled: boolean;
  start: (r: WandRequest) => void;
}) {
  const gt = useGT();
  const project =
    (current && projects.find((p) => matches(p, current))) ||
    projects.find((p) => !p.isScratch) ||
    projects[0];
  if (!project) return null;
  const open = (custom: boolean) => {
    const positions = new Map<string, number>();
    for (const row of document.querySelectorAll<HTMLElement>("[data-thread-item]"))
      positions.set(row.dataset.threadItem!, row.getBoundingClientRect().top);
    start({
      project,
      positions,
      scopeKey: JSON.stringify(projects.map((p) => [p.environmentId, p.id]).sort()),
      initial: custom
        ? null
        : request(
            project,
            "",
            projects.filter((p) => p.environmentId === project.environmentId),
          ),
    });
  };
  return (
    <SidebarHeaderIconButton
      label={gt`Organise threads`}
      tooltip={gt`Organise threads · Right-click for instructions`}
      disabled={disabled}
      onClick={() => open(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        open(true);
      }}
    >
      <WandIcon />
    </SidebarHeaderIconButton>
  );
}

export function SidebarWand({
  projects,
  threads,
  request: initial,
  close,
  settle,
  children,
  renderRow,
}: {
  children?: ReactNode;
  renderRow?: (t: Thread, settled: boolean) => ReactNode;
  projects: readonly Project[];
  threads: readonly Thread[];
  request: WandRequest;
  close: () => void;
  settle: ReturnType<typeof useThreadActions>["settleThread"];
}) {
  const gt = useGT();
  const project =
    projects.find(
      (p) => p.environmentId === initial.project.environmentId && p.id === initial.project.id,
    ) ??
    projects[0] ??
    initial.project;
  const destinations = projects.filter((p) => p.environmentId === project.environmentId);
  const [choices, setChoices] = useState(new Map<string, Project["id"]>());
  const [submitted, setSubmitted] = useState("");
  const [text, setText] = useState("");
  const [pending, setPending] = useState(
    initial.scopeKey &&
      initial.scopeKey !== JSON.stringify(projects.map((p) => [p.environmentId, p.id]).sort())
      ? null
      : initial.initial,
  );
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [partial, setPartial] = useState(false);
  const positions = useRef(initial.positions);
  const create = useOrchestrationCommand(threadEnvironment.create);
  const move = useOrchestrationCommand(threadEnvironment.setGroup);
  const { environmentId } = project;
  const scope = threads.filter((t) => destinations.some((p) => matches(p, t)) && visible(t));
  const locked = scope.filter((t) => protectedThread(t) && !plan?.items.some((c) => c.id === t.id));
  const failure = gt`Could not propose changes. Check Thread groups and the project text generation model.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consume only the current user-initiated request, never regenerate after a render
  useEffect(() => {
    if (!pending) return;
    let live = true;
    void pending.result.then((next) => {
      if (!live) return;
      setPending(null);
      setPlan(next);
      if (!next) setError(failure);
    });
    return () => {
      live = false;
    };
  }, [pending, failure]);
  const items = plan?.items ?? [];
  const changes = items.filter(changed);
  const destination = (c: Change) => {
    const override = choices.get(c.id);
    if (override) return destinations.find((p) => p.id === override);
    const named = destinations.filter((p) => p.title === c.suggestedProject);
    if (named.length === 1) return named[0];
    const peers = new Set(
      items
        .filter((item) => item.thread && c.group && item.group?.id === c.group.id)
        .map((item) => item.thread?.projectId),
    );
    if (peers.size === 1) return destinations.find((p) => peers.has(p.id));
    return destinations.find((p) => p.id === project.id) ?? destinations[0];
  };
  const stale = changes.some(
    (c) =>
      c.thread &&
      !scope.some(
        (t) =>
          t.id === c.id &&
          t.updatedAt === c.thread?.updatedAt &&
          !protectedThread(t) &&
          sameThreadGroup(t.group, c.thread.group),
      ),
  );
  const snapshot = () => {
    positions.current = new Map(
      [...document.querySelectorAll<HTMLElement>("[data-wand-row]")].map((el) => [
        el.dataset.wandRow!,
        el.getBoundingClientRect().top,
      ]),
    );
  };
  const order = [...(plan?.groups.map((g) => g.id) ?? []), "", "settle"];
  const ordered = order.flatMap((key) => items.filter((c) => bucket(c) === key));
  const movePreview = (ids: readonly string[], target: string, anchor?: string, after = false) => {
    if (!plan || saving || partial || pending) return;
    const batch = ordered.filter((c) => ids.includes(c.id));
    if (!batch.length || (target === "settle" && batch.some((c) => !c.thread))) return;
    const group = plan.groups.find((g) => g.id === target) ?? null;
    const rest = ordered.filter((c) => !ids.includes(c.id));
    const index = anchor
      ? rest.findIndex((c) => c.id === anchor)
      : rest.findIndex((c) => bucket(c) === target);
    const moved = batch.map((c) =>
      bucket(c) === target
        ? c
        : {
            ...c,
            group: target === "settle" ? (c.thread?.group ?? null) : group,
            settle: target === "settle",
            why: "",
          },
    );
    snapshot();
    rest.splice(index < 0 ? rest.length : index + Number(after), 0, ...moved);
    setPlan({ ...plan, items: rest });
  };
  const correct = (id: string, target: string) => {
    if (!plan || saving || partial || pending) return;
    snapshot();
    const next = items.flatMap((c) => {
      if (c.id !== id) return [c];
      if (target === "reset")
        return c.thread ? [{ ...c, settle: false, group: c.thread.group ?? null, why: "" }] : [];
      if (target === "settle")
        return c.thread ? [{ ...c, settle: true, group: c.thread.group ?? null, why: "" }] : [c];
      const group = plan.groups.find((g) => g.id === target) ?? null;
      return [{ ...c, group, settle: false, why: "" }];
    });
    setPlan({ ...plan, items: next });
  };
  const apply = async () => {
    if (saving || partial || !changes.length) return;
    setSaving(true);
    let completed = 0;
    const live = (c: Change) => {
      if (!c.thread) return true;
      const now = readThreadShell(scopeThreadRef(environmentId, c.id));
      return (
        now &&
        now.projectId === c.thread.projectId &&
        !protectedThread(now) &&
        sameThreadGroup(now.group, c.thread.group) &&
        now.updatedAt === c.thread.updatedAt
      );
    };
    const applied = await settlePromise(async () => {
      if (
        !readEnvironmentThreadGroupsEnabled(environmentId) ||
        !destinations.length ||
        !changes.every(live)
      )
        throw new Error();
      const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
      const models = new Map(
        destinations.map((p) => [
          p.id,
          p.defaultModelSelection ??
            (config &&
              resolveProjectDefaultProviderModelSelection(
                config.providers,
                config.settings,
                p.id,
              )) ??
            scope.find((t) => t.projectId === p.id)?.modelSelection,
        ]),
      );
      const modelFor = (c: Change) => {
        const to = destination(c);
        return to && models.get(to.id);
      };
      if (changes.some((c) => !c.thread && !modelFor(c))) throw new Error();
      for (const c of changes) {
        if (!live(c)) throw new Error();
        const model = modelFor(c);
        const result =
          !c.thread && model
            ? await create({
                environmentId,
                input: {
                  threadId: c.id,
                  projectId: destination(c)!.id,
                  title: c.title,
                  modelSelection: model,
                  runtimeMode: "approval-required",
                  interactionMode: "default",
                  branch: null,
                  worktreePath: null,
                  ...(c.group ? { group: c.group } : {}),
                },
              })
            : c.settle
              ? await settle(scopeThreadRef(environmentId, c.id))
              : await move({
                  environmentId,
                  input: { threadId: c.id, group: c.group, expectedGroup: c.thread?.group ?? null },
                });
        if (result._tag !== "Success") throw new Error();
        completed++;
      }
      close();
    });
    setSaving(false);
    if (applied._tag === "Failure") {
      setPartial(true);
      setError(
        gt`Stopped after ${{ completed }} changes. Close and review the current sidebar before trying again.`,
      );
    }
  };

  const original = groupsOf(scope);
  const row = (c: Change) => {
    const to = c.thread ? null : destination(c);
    const key = scopedThreadKey(scopeThreadRef(environmentId, c.id));
    const disabled = saving || partial || !!pending;
    return (
      <motion.div
        className="has-[[data-wand-lifted]]:relative has-[[data-wand-lifted]]:z-20"
        key={c.id}
        data-wand-row={key}
        transition={spring.slow}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        ref={(node) => {
          if (!node) return;
          const top = positions.current.get(key);
          if (top === undefined) return;
          positions.current.delete(key);
          // Travel only within this row, even when the destination is many
          // groups away. A full-height translation crosses unrelated labels.
          const box = node.getBoundingClientRect();
          const travel = Math.max(-box.height / 3, Math.min(box.height / 3, top - box.top));
          if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
            node.animate([{ translate: "0 " + travel + "px" }, { translate: "0 0" }], {
              duration: 240,
              easing: "ease-out",
            });
        }}
      >
        <WandDragRow item={c} disabled={disabled}>
          <div className={c.thread ? "min-w-0 flex-1" : "ms-8 min-w-0 flex-1"}>
            {renderRow && c.thread ? (
              <ul className="pointer-events-none min-w-0 list-none" inert>
                {renderRow({ ...c.thread, group: c.group }, c.settle)}
              </ul>
            ) : (
              <SharedTooltipTrigger
                label={c.why || c.title}
                render={<div className="truncate text-sm" />}
              >
                {c.title}
              </SharedTooltipTrigger>
            )}
            {to && (
              <Menu>
                <MenuTrigger
                  disabled={disabled}
                  aria-label={gt`Create new threads in` + ": " + to.title}
                  render={
                    <button
                      type="button"
                      className="relative flex max-w-full items-center gap-1 rounded-md py-0.5 text-xs text-muted-foreground hover:text-foreground"
                    />
                  }
                >
                  <FolderIcon className="size-3" />
                  <span className="truncate">{to.title}</span>
                  <ChevronDownIcon className="size-3" />
                </MenuTrigger>
                <MenuPopup align="start">
                  {destinations.map((d) => (
                    <MenuItem
                      key={d.id}
                      onClick={() => setChoices((prev) => new Map(prev).set(c.id, d.id))}
                    >
                      {d.title}
                      {to.id === d.id && <CheckIcon className="ms-auto size-3" />}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            )}
            {changed(c) && c.thread && (
              <SharedTooltipTrigger
                label={c.why || c.title}
                render={
                  <div
                    className={
                      c.thread
                        ? "ms-10 truncate pb-1 text-xs text-muted-foreground"
                        : "truncate text-xs text-muted-foreground"
                    }
                  />
                }
              >
                {c.settle
                  ? gt`Settle`
                  : (c.thread.group?.name ?? gt`Ungrouped`) +
                    " → " +
                    (c.group?.name ?? gt`Ungrouped`)}
              </SharedTooltipTrigger>
            )}
          </div>
          {changed(c) && (
            <button
              type="button"
              aria-label={gt`Undo`}
              disabled={disabled}
              className="relative p-1"
              onClick={() => correct(c.id, "reset")}
            >
              <Undo2Icon className="size-3.5" />
            </button>
          )}
          <Menu>
            <MenuTrigger
              disabled={disabled}
              aria-label={c.title}
              render={<Button size="icon-micro" variant="ghost-muted" type="button" />}
            >
              <ChevronDownIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => correct(c.id, "")}>{gt`Ungrouped`}</MenuItem>
              {plan?.groups.map((g) => (
                <MenuItem key={g.id} onClick={() => correct(c.id, g.id)}>
                  <ThreadGroupIcon icon={g.icon} className="size-4" />
                  {g.name}
                </MenuItem>
              ))}
              {c.thread && (
                <MenuItem onClick={() => correct(c.id, "settle")}>{gt`Settled`}</MenuItem>
              )}
            </MenuPopup>
          </Menu>
        </WandDragRow>
      </motion.div>
    );
  };
  const quiet = (t: Thread) => (
    <ul key={t.id} className="pointer-events-none list-none opacity-60" inert>
      {renderRow ? renderRow(t, false) : <li>{t.title}</li>}
    </ul>
  );
  const section = (group: ThreadGroup | null, settled = false, drag = false) => {
    const target = settled ? "settle" : (group?.id ?? "");
    const rows = items.filter((c) =>
      settled ? c.settle : !c.settle && (c.group?.id ?? "") === target,
    );
    const members = group
      ? threads.filter((t) => t.group?.id === group.id && !t.deletedAt && !t.archivedAt)
      : [];
    const incoming = group ? rows.filter(changed) : [];
    const hidden =
      group &&
      original.some((g) => g.id === group.id) &&
      !rows.length &&
      members
        .filter(visible)
        .every((t) =>
          changes.some(
            (c) =>
              c.thread === t ||
              (c.thread?.id === t.id && c.thread.environmentId === t.environmentId),
          ),
        );
    if (!rows.length && !group && !drag) return null;
    const fixed = group ? locked.filter((t) => !t.pinnedAt && t.group?.id === group.id) : [];
    const fresh = group && !original.some((g) => g.id === group.id);
    return (
      <WandSection key={target} target={target}>
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring.moderate}
          className="flex min-h-8 items-center gap-2 px-3 text-sm font-semibold"
        >
          {group ? (
            <ThreadGroupIcon icon={group.icon} className="size-4" />
          ) : settled ? (
            <CheckCheckIcon className="size-4" />
          ) : null}
          <span className="truncate">{group?.name ?? (settled ? gt`Settled` : gt`Ungrouped`)}</span>
          {incoming.length > 0 && (
            <SharedTooltipTrigger
              label={
                fresh
                  ? gt`Members can message one another`
                  : gt`Joining gives access to group history`
              }
              render={
                <button
                  type="button"
                  aria-label={
                    fresh
                      ? gt`Members can message one another`
                      : gt`Joining gives access to group history`
                  }
                  className="text-primary"
                />
              }
            >
              <UsersIcon className="size-3.5" />
            </SharedTooltipTrigger>
          )}
          <span className="ms-auto text-xs font-normal text-muted-foreground">
            {fresh ? gt`New` : rows.length + fixed.length}
          </span>
        </motion.div>
        {hidden && (
          <p className="px-1 text-xs text-muted-foreground">{gt`This group will disappear from the active sidebar.`}</p>
        )}
        {fixed.map(quiet)}
        {rows.map(row)}
      </WandSection>
    );
  };
  return (
    <div
      className="flex min-h-full flex-1 flex-col gap-1 text-sidebar-foreground"
      data-thread-selection-safe=""
    >
      <form
        className="space-y-2 px-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (saving || pending || partial) return;
          setError("");
          setSubmitted(text);
          for (const el of document.querySelectorAll<HTMLElement>("[data-thread-item]"))
            positions.current.set(el.dataset.threadItem!, el.getBoundingClientRect().top);
          setChoices(new Map());
          setPending(request(project, text, destinations));
        }}
      >
        <div className="flex items-end gap-1 rounded-2xl border bg-background/40 p-1 focus-within:border-ring">
          <textarea
            style={{ fieldSizing: "content", maxHeight: "9rem" }}
            ref={(el) => {
              if (!initial.initial && el && !plan && !pending && el.value === "") el.focus();
            }}
            rows={1}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            disabled={!!pending || saving || partial}
            aria-label={gt`Instructions`}
            placeholder={gt`Organise existing work or describe a new team…`}
            className="min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button
            size="icon-xs"
            className="mb-0.5 me-0.5"
            type="submit"
            aria-label={pending ? gt`Organising…` : gt`Suggest`}
            disabled={!!pending || saving || partial}
          >
            {pending ? (
              <LoaderCircleIcon className="size-4 animate-spin" />
            ) : (
              <ArrowUpIcon className="size-4" />
            )}
          </Button>
        </div>
        {stale && !partial && !saving && (
          <p
            role="alert"
            className="text-xs text-muted-foreground"
          >{gt`Threads changed. Refresh the proposal before applying.`}</p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive-foreground">
            {error}
          </p>
        )}
        {plan && !pending && !partial && !changes.length && (
          <p className="text-xs text-muted-foreground">{gt`No changes suggested.`}</p>
        )}
      </form>
      {plan ? (
        <div>
          {locked.filter((t) => t.pinnedAt).map(quiet)}
          <WandSort
            ordered={ordered}
            move={movePreview}
            label={(target) =>
              plan.groups.find((g) => g.id === target)?.name ??
              (target === "settle" ? gt`Settled` : gt`Ungrouped`)
            }
          >
            {(drag) => (
              <>
                {plan.groups.map((g) => section(g, false, drag))}
                {section(null, false, drag)}
                {section(null, true, drag)}
              </>
            )}
          </WandSort>
        </div>
      ) : children ? (
        <div inert>{children}</div>
      ) : (
        scope
          .filter((t) => !protectedThread(t))
          .map((t) => (
            <div key={t.id} className="truncate px-2 py-2 text-sm">
              {t.title}
            </div>
          ))
      )}
      {plan && locked.filter((t) => !t.pinnedAt && !t.group).map(quiet)}
      <div className="sticky bottom-0 z-10 mt-auto flex items-center justify-end gap-2 bg-sidebar px-2 py-3">
        <Button
          size="sm"
          type="button"
          variant="ghost"
          disabled={saving}
          onClick={() => {
            pending?.abort.abort();
            close();
          }}
        >
          {partial ? gt`Close` : gt`Discard`}
        </Button>
        {plan && !partial && (
          <Button
            size="sm"
            disabled={!changes.length || !!pending || saving || submitted !== text || stale}
            onClick={() => void apply()}
          >
            {gt`Apply`} · {changes.length}
          </Button>
        )}
      </div>
    </div>
  );
}
