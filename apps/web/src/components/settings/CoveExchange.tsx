import { useEffect, useEffectEvent, useState } from "react";
import { T, useGT } from "gt-react";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { ChevronRightIcon, ArrowRightIcon } from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type CoveMessage, type CoveSubject, type CoveRoom } from "@t3tools/contracts/cove";
import { useAtomCommand } from "../../state/use-atom-command";
import { orchestrationEnvironment } from "../../state/orchestration";
import { readThreadShell } from "../../state/entities";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";
import { canShareThread, coveMessages } from "./coveTranscript";
import { useCoveScopes, useCoveError } from "./coveSharing";
import { linkCove, refreshCove } from "../../connection/coveWorkspace";
import { coveRequest, type CoveDevice } from "../../connection/coveClient";

export type CoveScope = {
  key: string;
  title: string;
  subjects: CoveSubject[];
  threads: EnvironmentThreadShell[];
  group?: boolean;
};
type Source = { thread: EnvironmentThreadShell; subject: number };

function sameSource(thread: EnvironmentThreadShell) {
  const latest = readThreadShell(scopeThreadRef(thread.environmentId, thread.id));
  return (
    latest &&
    canShareThread(latest) &&
    latest.projectId === thread.projectId &&
    latest.latestRun?.runId === thread.latestRun?.runId &&
    latest.updatedAt === thread.updatedAt
  );
}

function Speaker({ role }: { role: CoveMessage["role"] }) {
  return role === "assistant" ? <T>Assistant</T> : <T>User</T>;
}

export function CoveExchange({
  subjects,
  peer,
  sources,
  reply,
  busy,
  ready,
  send,
}: {
  peer: string;
  subjects: readonly CoveSubject[];
  sources: Source[];
  reply: boolean;
  busy: boolean;
  ready: boolean;
  send: (text: string, messages: CoveMessage[]) => Promise<void>;
}) {
  const gt = useGT();
  const load = useAtomCommand(orchestrationEnvironment.threadTranscript, { reportFailure: false });
  const [preview, setPreview] = useState<{ rows: CoveMessage[]; sources: Source[] }>();
  const [excluded, setExcluded] = useState(new Set<number>());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const selected = preview?.rows.filter((_, i) => !excluded.has(i)) ?? [];
  const tooLarge =
    selected.length > 2000 || new TextEncoder().encode(JSON.stringify(selected)).length > 524288;
  const blocked = sources.some(({ thread }) => !canShareThread(thread));

  const read = useEffectEvent(async () => {
    const rows: CoveMessage[] = [];
    for (const { thread, subject } of sources) {
      if (!sameSource(thread)) throw new Error();
      const result = await load({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      });
      if (result._tag !== "Success" || result.value.threadId !== thread.id || !sameSource(thread))
        throw new Error();
      const messages = coveMessages(result.value.items, subject);
      if (!messages.length) throw new Error("empty");
      for (const message of messages) rows.push(message);
    }
    return { rows, sources };
  });
  const failed = useEffectEvent((cause: unknown) =>
    setError(
      cause instanceof Error && cause.message === "empty"
        ? gt`No shareable conversation in this thread.`
        : gt`Could not load a stable transcript. Wait for the turn to finish and try again.`,
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opening a sharing control explicitly loads a frozen local preview. Never replace reviewed content on a push.
  useEffect(() => {
    if (blocked) return;
    let alive = true;
    void read()
      .then((data) => {
        if (!alive) return;
        const last = reply ? data.rows.findLastIndex((m) => m.role === "user") : data.rows.length;
        setExcluded(new Set(data.rows.slice(0, Math.max(0, last)).map((_, i) => i)));
        setPreview(data);
      })
      .catch((e) => {
        if (alive) failed(e);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [blocked, reply]);
  async function submit() {
    if (preview?.sources.some(({ thread }) => !sameSource(thread))) {
      setPreview(undefined);
      setError(gt`Could not load a stable transcript. Wait for the turn to finish and try again.`);
      return;
    }
    await send(text, selected);
  }

  if (blocked)
    return (
      <p className="text-sm">
        <T>Wait for the thread to stop before sharing.</T>
      </p>
    );
  if (loading)
    return (
      <p role="status">
        <T>Loading…</T>
      </p>
    );
  if (error) return <p role="alert">{error}</p>;
  return (
    <div className="space-y-3">
      {preview && (
        <>
          <details className="group/review rounded-xl bg-muted/45 px-3 py-2.5 text-sm">
            <summary className="flex cursor-pointer list-none items-center gap-2 font-medium">
              <ChevronRightIcon className="size-4 motion-safe:transition-transform group-open/review:rotate-90" />
              <T>Review messages</T>
              <span className="ms-auto text-xs font-normal tabular-nums text-muted-foreground">
                {selected.length} / {preview.rows.length}
              </span>
            </summary>
            <div className="mt-3 space-y-2">
              <div className="flex items-center gap-2">
                <Checkbox
                  aria-label={gt`Select all messages`}
                  disabled={busy}
                  checked={excluded.size === 0}
                  indeterminate={excluded.size > 0 && selected.length > 0}
                  onCheckedChange={(value) =>
                    setExcluded(new Set(value ? [] : preview.rows.map((_, i) => i)))
                  }
                />
                <span className="text-xs tabular-nums">
                  {selected.length} / {preview.rows.length}
                </span>
              </div>
              <div className="max-h-52 space-y-3 overflow-y-auto pe-2">
                {preview.rows.map((message, i) => (
                  // oxlint-disable-next-line react/no-array-index-key -- Selections address immutable preview positions; identical messages may repeat.
                  <label key={i} className="flex items-start gap-2">
                    <Checkbox
                      disabled={busy}
                      checked={!excluded.has(i)}
                      onCheckedChange={(value) => {
                        const next = new Set(excluded);
                        if (value) next.delete(i);
                        else next.add(i);
                        setExcluded(next);
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-muted-foreground">
                        {subjects.length > 1 && subjects[message.subject]?.title + " · "}
                        <Speaker role={message.role} />
                      </span>
                      <span className="block whitespace-pre-wrap wrap-anywhere select-text">
                        {message.text}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </details>
          {reply && (
            <div className="max-h-44 space-y-2 overflow-y-auto text-sm">
              {selected.map((m, i) => (
                // oxlint-disable-next-line react/no-array-index-key -- Read-only preview of the selected snapshot.
                <p key={i} className="whitespace-pre-wrap wrap-anywhere">
                  <span className="text-xs font-medium text-muted-foreground">
                    <Speaker role={m.role} /> ·{" "}
                  </span>
                  {m.text}
                </p>
              ))}
            </div>
          )}
          {!reply && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              <T>
                Only checked messages, titles, repository names and your note will be shared. Check
                for secrets. Files and tool logs stay private.
              </T>
            </p>
          )}
          {tooLarge && (
            <p role="alert">
              <T>Choose fewer messages. The limit is 2,000 messages or 512 KiB.</T>
            </p>
          )}
        </>
      )}
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          <T>Handoff note</T>
        </summary>
        <Textarea
          rows={2}
          disabled={busy}
          value={text}
          maxLength={8000}
          onChange={(e) => setText(e.target.value)}
          aria-label={gt`Handoff note`}
          placeholder={gt`Where did you leave off? Include a pushed commit if relevant.`}
        />
      </details>
      <div className="flex items-center justify-end gap-2">
        <Button
          disabled={
            busy || loading || !ready || tooLarge || (!selected.length && (!reply || !text.trim()))
          }
          onClick={() => void submit()}
          size="sm"
        >
          {reply ? <T>Pass control</T> : <T>Share conversation</T>}
          <ArrowRightIcon />
          {peer && <span className="max-w-32 truncate">@{peer}</span>}
        </Button>
      </div>
    </div>
  );
}

export function CovePass({
  device,
  room,
  index,
  scope,
  done,
}: {
  device: CoveDevice;
  room: CoveRoom;
  index: number;
  scope: string;
  done: () => void;
}) {
  const selected = useCoveScopes().find((c) => c.key === scope);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const describe = useCoveError();
  if (!selected || selected.subjects[0]?.repo !== room.subjects[index]?.repo)
    return <T>Open a matching GitHub project to continue.</T>;
  return (
    <>
      <CoveExchange
        subjects={room.subjects}
        peer={room.owner === device.login ? room.recipient : room.owner}
        ready={room.next === device.login}
        sources={[{ thread: selected.threads[0]!, subject: index }]}
        reply
        busy={busy}
        send={async (text, messages) => {
          setBusy(true);
          const reply = await settlePromise(async () => {
            const result = await coveRequest(device, {
              type: "reply",
              id: room.id,
              revision: room.revision,
              text,
              messages,
            });
            if (!result.room) throw new Error("incompatible");
            linkCove(device, result.room, []);
            done();
          });
          setBusy(false);
          if (reply._tag === "Failure") {
            setError(describe(squashAtomCommandFailure(reply)));
            void refreshCove(device).catch(() => undefined);
          }
        }}
      />
      {error && <p role="alert">{error}</p>}
    </>
  );
}
