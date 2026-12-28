import { createContext, type ReactNode } from "react";
import { T, useGT } from "gt-react";
import { MessageSquareTextIcon, XIcon, PlusIcon } from "lucide-react";
import { type CovePost, type CoveRoom } from "@t3tools/contracts/cove";
import { type ProjectId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { coveRequest, type CoveDevice } from "../../connection/coveClient";
import { useCove } from "../../connection/coveWorkspace";
import { transcriptFile } from "../settings/coveTranscript";
import type { ComposerFileAttachment } from "../../composerDraftStore";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";

export interface CoveComposer {
  room: CoveRoom;
  device: CoveDevice;
  index: number;
  posts: readonly CovePost[];
  received: readonly CovePost[];
  destination: ScopedThreadRef;
  projectId: ProjectId;
  pass: ReactNode;
  include: boolean;
  note: CovePost | undefined;
  includeNote: boolean;
  setIncludeNote: (v: boolean) => void;
  incoming: boolean;
  setInclude: (v: boolean) => void;
  onStarted: (ref: ScopedThreadRef) => void;
}
export const CoveComposerContext = createContext<CoveComposer | null>(null);
export async function stillMyTurn(c: CoveComposer) {
  if (c.room.next !== c.device.login || useCove.getState().device !== c.device) return false;
  const latest = await coveRequest(c.device, { type: "read", id: c.room.id });
  return (
    latest.room?.revision === c.room.revision &&
    latest.room.next === c.device.login &&
    useCove.getState().device === c.device
  );
}
export function coveFile(c: CoveComposer): ComposerFileAttachment {
  const file = transcriptFile(
    c.room.subjects[c.index]!,
    c.index,
    c.include ? c.received : [],
    c.includeNote ? c.note : undefined,
  );
  return {
    id: randomUUID(),
    type: "file",
    file,
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  };
}
export function CoveComposerLine({ value: c }: { value: CoveComposer }) {
  const gt = useGT();
  const peer = c.room.owner === c.device.login ? c.room.recipient : c.room.owner;
  const mine = c.room.next === c.device.login;
  return (
    <div className="mb-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      {mine ? (
        <>
          <span className="me-auto px-2">
            <T>Your turn</T>
          </span>
          {c.incoming && (
            <Button
              size="sm"
              variant={c.include ? "outline" : "ghost"}
              aria-pressed={c.include}
              aria-label={gt`Shared threads` + " · @" + peer}
              onClick={() => c.setInclude(!c.include)}
            >
              <MessageSquareTextIcon />@{peer} ·{" "}
              {c.received.filter((p) => p.author === peer).length}{" "}
              {c.include ? <XIcon /> : <PlusIcon />}
            </Button>
          )}
          {c.note && (
            <Button
              size="sm"
              variant={c.includeNote ? "outline" : "ghost"}
              aria-pressed={c.includeNote}
              title={c.note.text}
              onClick={() => c.setIncludeNote(!c.includeNote)}
            >
              <T>Handoff note</T>
              {c.includeNote ? <XIcon /> : <PlusIcon />}
            </Button>
          )}
          {c.pass}
        </>
      ) : (
        <span className="px-2 py-1">
          <T>Waiting for reply</T> · @{peer} · <T>Private draft</T>
        </span>
      )}
    </div>
  );
}
