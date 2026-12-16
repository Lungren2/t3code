import type {
  GroupChatMessage,
  GroupWork,
  GroupWorkChange,
  GroupWorkItem,
  GroupWorkKind,
  GroupWorkStatus,
  ThreadId,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { ReplyPreview } from "./ReplyPreview";

export const workKinds = {
  task: msg("Task"),
  decision: msg("Decision"),
  constraint: msg("Constraint"),
} satisfies Record<GroupWorkKind, string>;
export const workStates = {
  open: msg("Open"),
  working: msg("In progress"),
  blocked: msg("Blocked"),
  ready: msg("Ready for review"),
  accepted: msg("Accepted"),
  stale: msg("Needs review"),
} satisfies Record<GroupWorkStatus, string>;

function Choice<Value extends string>({
  label,
  options,
  value,
  choose,
}: {
  label: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  choose: (value: Value) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select<Value>
        items={options}
        value={value}
        onValueChange={(next) => {
          if (next !== null) choose(next);
        }}
      >
        <SelectTrigger id={id} aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              <span className="block truncate">{option.label}</span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

export function GroupWorkEditor({
  work,
  item,
  source,
  names,
  busy,
  submit,
  back,
}: {
  work: GroupWork;
  item: GroupWorkItem | undefined;
  source: GroupChatMessage | undefined;
  names: ReadonlyMap<ThreadId, string>;
  busy: boolean;
  submit: (change: GroupWorkChange) => void;
  back: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const [title, setTitle] = useState(
    item?.title ??
      (source && !source.imageOnly ? source.text.replace(/\s+/gu, " ").slice(0, 160) : ""),
  );
  const [kind, setKind] = useState<GroupWorkKind>(item?.kind ?? "task");
  const [owner, setOwner] = useState<ThreadId | "">(item?.ownerId ?? "");
  const [dependencies, setDependencies] = useState<readonly string[]>(item?.dependencies ?? []);
  const [status, setStatus] = useState<GroupWorkStatus>(
    item?.status === "stale" ? "open" : (item?.status ?? "open"),
  );
  const [blocker, setBlocker] = useState(item?.blocker ?? "");
  const [evidence, setEvidence] = useState(item?.evidence ?? []);
  const [note, setNote] = useState("");
  const proof = note.trim() ? [...new Set([...evidence, note.trim()])] : evidence;
  const changed =
    item && work.items.find((entry) => entry.id === item.id)?.revision !== item.revision;
  const others = work.items.filter((entry) => entry.id !== item?.id);
  const prerequisite = others.find(
    (entry) => dependencies.includes(entry.id) && entry.status !== "accepted",
  );
  const problem = changed
    ? gt`This item changed. Go back and reopen it before saving.`
    : (status === "working" || status === "ready") && prerequisite
      ? gt`Waiting for acceptance: ${{ title: prerequisite.title }}`
      : !owner && (status === "working" || (status === "ready" && kind === "task"))
        ? gt`Assign an owner first.`
        : status === "ready" && !proof.length
          ? gt`Add evidence before requesting review.`
          : status === "blocked" && !blocker.trim()
            ? gt`Describe what’s blocking this work.`
            : null;
  const disabled = !!problem || busy || !title.trim();
  const save = () => {
    if (disabled) return;
    const fields = { title: title.trim(), ownerId: owner || null, dependencies };
    submit(
      item
        ? {
            type: "update",
            id: item.id,
            ...fields,
            status,
            evidence: proof,
            blocker: status === "blocked" ? blocker.trim() : null,
          }
        : {
            type: "create",
            id: randomUUID(),
            kind,
            ...fields,
            sourceMessageId: source?.id ?? null,
          },
    );
  };
  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-3">
        {source && <ReplyPreview message={source} names={names} />}
        <form
          id={id}
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <div className="space-y-2">
              <Label htmlFor={id + "-title"}>
                <T>Title</T>
              </Label>
              <Input
                id={id + "-title"}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
                maxLength={160}
              />
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-3">
              {item ? (
                <Choice<GroupWorkStatus>
                  label={gt`Status`}
                  value={status}
                  choose={setStatus}
                  options={(["open", "working", "blocked", "ready"] as const)
                    .filter(
                      (value) =>
                        value !== "ready" ||
                        item.status !== "ready" ||
                        (owner || null) === item.ownerId,
                    )
                    .map((value) => ({
                      value,
                      label: m(workStates[value]),
                    }))}
                />
              ) : (
                <Choice<GroupWorkKind>
                  label={gt`Type`}
                  value={kind}
                  choose={setKind}
                  options={(["task", "decision", "constraint"] as const).map((value) => ({
                    value,
                    label: m(workKinds[value]),
                  }))}
                />
              )}
              <Choice<ThreadId | "">
                label={gt`Owner`}
                value={owner}
                choose={(next) => {
                  setOwner(next);
                  if (
                    item?.status === "ready" &&
                    status === "ready" &&
                    (next || null) !== item.ownerId
                  )
                    setStatus("open");
                }}
                options={[
                  { value: "", label: gt`Unassigned` },
                  ...Array.from(names, ([value, label]) => ({ value, label })),
                  ...(owner && !names.has(owner)
                    ? [{ value: owner, label: gt`Former member` }]
                    : []),
                ]}
              />
            </div>
            {status === "blocked" && (
              <div className="space-y-2">
                <Label htmlFor={id + "-blocker"}>
                  <T>Blocker</T>
                </Label>
                <Textarea
                  id={id + "-blocker"}
                  rows={2}
                  maxLength={512}
                  value={blocker}
                  onChange={(event) => setBlocker(event.target.value)}
                />
              </div>
            )}
            {item && (
              <div className="space-y-2">
                <Label htmlFor={id + "-evidence"}>
                  <T>Evidence</T>
                </Label>
                {Array.from(new Set(evidence), (entry) => (
                  <div key={entry} className="flex items-start justify-between gap-2 text-sm">
                    <p className="min-w-0 whitespace-pre-wrap wrap-anywhere">{entry}</p>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setEvidence(evidence.filter((line) => line !== entry))}
                    >
                      <T>Remove</T>
                    </Button>
                  </div>
                ))}
                {evidence.length < 12 && (
                  <Textarea
                    id={id + "-evidence"}
                    rows={2}
                    maxLength={512}
                    placeholder={gt`Add a result, reference or test report`}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                )}
              </div>
            )}
            {others.length > 0 && (
              <fieldset className="min-w-0 space-y-2">
                <legend className="text-sm font-medium">
                  <T>Depends on</T>
                </legend>
                <div className="max-h-36 space-y-2 overflow-y-auto overscroll-contain py-1">
                  {others.map((entry) => {
                    const selected = dependencies.includes(entry.id);
                    return (
                      <Label key={entry.id} className="flex">
                        <Checkbox
                          checked={selected}
                          disabled={!selected && dependencies.length >= 20}
                          onCheckedChange={(checked) =>
                            setDependencies(
                              checked
                                ? [...dependencies, entry.id]
                                : dependencies.filter((d) => d !== entry.id),
                            )
                          }
                        />
                        <span className="min-w-0 wrap-anywhere">{entry.title}</span>
                      </Label>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </fieldset>
        </form>
      </div>
      {problem && (
        <p role="status" className="px-6 pb-3 text-sm wrap-anywhere text-warning-foreground">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-2">
        <Button variant="outline" disabled={busy} onClick={back}>
          <T>Back</T>
        </Button>
        <Button type="submit" form={id} disabled={disabled}>
          {item ? <T>Save changes</T> : <T>Create work item</T>}
        </Button>
      </div>
    </>
  );
}
