import { useEffect, useEffectEvent, useState } from "react";
import { T, useGT } from "gt-react";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRightIcon, RefreshCwIcon, UsersIcon, ArrowRightLeftIcon } from "lucide-react";
import { type CoveResult, type CoveRoom } from "@t3tools/contracts/cove";
import { coveRequest, type CoveDevice } from "../connection/coveClient";
import { useCove, refreshCove, linkCove, unlinkCove } from "../connection/coveWorkspace";
import { WorkspacePageHeader } from "./WorkspacePageHeader";
import { SidebarInset } from "./ui/sidebar";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "./ui/menu";
import { Popover, PopoverTrigger, PopoverPopup } from "./ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { isElectron } from "../env";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { CovePeople } from "./CoveWorkspace";

import { CoveContinue } from "./settings/CoveContinue";
import { useCoveError } from "./settings/coveSharing";
import { CovePanel } from "./settings/CoveRemoteSettings";

function peer(room: CoveRoom, device: CoveDevice) {
  return room.owner === device.login ? room.recipient : room.owner;
}

function Inbox({ device }: { device: CoveDevice }) {
  const rooms = useCove((s) => s.rooms);
  const navigate = useNavigate();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
      <div className="chat-content-lane mx-auto py-8">
        {!rooms.length && (
          <p className="text-center text-sm text-muted-foreground">
            <T>No shared threads yet.</T>
          </p>
        )}
        {rooms
          .toSorted((a, b) => Number(b.next === device.login) - Number(a.next === device.login))
          .map((room) => (
            <button
              key={room.id}
              type="button"
              className="group flex w-full cursor-pointer items-center gap-4 rounded-xl px-3 py-3.5 text-start hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => void navigate({ to: "/shared", search: { room: room.id } })}
            >
              <CovePeople room={room} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{room.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  @{peer(room, device)} · {room.subjects[0]?.repo}
                </span>
              </span>
              {room.next === device.login ? (
                <span className="text-xs font-medium text-primary">
                  <T>Your turn</T>
                </span>
              ) : null}
              <ArrowRightIcon className="size-4 text-muted-foreground motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
            </button>
          ))}
      </div>
    </div>
  );
}

export function CovePage({
  roomId,
  initialIndex,
}: {
  roomId: string | undefined;
  initialIndex: number;
}) {
  const device = useCove((s) => s.device);
  return (
    <SidebarInset
      role="main"
      className="flex h-dvh min-h-0 flex-col overflow-hidden overscroll-y-none"
    >
      {device ? (
        <Conversation
          key={device.deviceId + ":" + roomId}
          device={device}
          roomId={roomId}
          initialIndex={initialIndex}
        />
      ) : (
        <div className="m-auto max-w-md p-6">
          <CovePanel />
        </div>
      )}
    </SidebarInset>
  );
}

function Conversation({
  roomId,
  initialIndex,
  device,
}: {
  device: CoveDevice;
  roomId: string | undefined;
  initialIndex: number;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const describe = useCoveError();
  const [detail, setDetail] = useState<CoveResult>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [query, setQuery] = useState({ roomId });
  const [subject, setSubject] = useState(initialIndex);
  const room = detail?.room;
  const index = room?.subjects[subject] ? subject : 0;
  const selected = room?.subjects[index];
  const mine = room?.next === device.login;
  const inbox = () => void navigate({ to: "/shared", search: {} });
  const refresh = () => {
    setDetail(undefined);
    setBusy(true);
    setError("");
    setQuery({ roomId });
  };
  const report = useEffectEvent((e: unknown) => setError(describe(e)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read only the explicitly opened conversation; never subscribe to peer messages.
  useEffect(() => {
    let live = true;
    const request = query.roomId
      ? coveRequest(device, { type: "read", id: query.roomId })
      : refreshCove(device);
    void request
      .then((result) => {
        if (!live || !result) return;
        if (!result.room) throw new Error("missing");
        linkCove(device, result.room, []);
        setDetail(result);
      })
      .catch((e) => {
        if (!live) return;
        if (query.roomId && e instanceof Error && ["access", "missing"].includes(e.message))
          unlinkCove(device, query.roomId);
        report(e);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [device, query]);
  async function stop() {
    if (!room) return;
    setBusy(true);
    try {
      await coveRequest(device, { type: "remove", id: room.id });
      unlinkCove(device, room.id);
      inbox();
    } catch (e) {
      setError(describe(e));
    }
    setBusy(false);
  }
  async function passNote() {
    if (!room || !mine || !note.trim()) return;
    setBusy(true);
    const reply = await settlePromise(async () => {
      const result = await coveRequest(device, {
        type: "reply",
        id: room.id,
        revision: room.revision,
        text: note,
      });
      if (!result.room) throw new Error("missing");
      linkCove(device, result.room, []);
      setDetail(result);
      setNote("");
      setError("");
    });
    setBusy(false);
    if (reply._tag === "Failure") setError(describe(squashAtomCommandFailure(reply)));
  }
  return (
    <>
      <WorkspacePageHeader electron={isElectron} data-chat-header className="min-w-0 gap-2">
        {!roomId && <UsersIcon className="size-4" />}
        <h1 className="min-w-0 truncate text-sm font-semibold">
          {room?.title ?? gt`Shared threads`}
        </h1>
        {room && room.subjects.length > 1 && (
          <div className="min-w-0 max-w-52 [-webkit-app-region:no-drag]">
            <Select value={String(index)} onValueChange={(v) => setSubject(Number(v))}>
              <SelectTrigger aria-label={gt`Thread`}>
                <SelectValue>{() => selected?.title}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {room.subjects.map((s, i) => (
                  // oxlint-disable-next-line react/no-array-index-key -- Subject order is the room's permanent identity.
                  <SelectItem key={i} value={String(i)}>
                    {s.title} · {s.repo}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        <div className="ms-auto flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
          {room && (
            <Menu
              onOpenChange={(v) => {
                if (!v) setConfirm(false);
              }}
            >
              <MenuTrigger
                render={<Button variant="ghost" size="sm" aria-label={"@" + peer(room, device)} />}
              >
                <CovePeople room={room} />
                <span className="hidden text-xs text-muted-foreground sm:inline">
                  @{peer(room, device)}
                </span>
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={inbox}>
                  <T>Shared threads</T>
                </MenuItem>
                {device.login === room.owner && (
                  <MenuItem
                    closeOnClick={false}
                    disabled={busy}
                    onClick={() => (confirm ? void stop() : setConfirm(true))}
                  >
                    {confirm ? <T>Delete for both people?</T> : <T>Stop sharing</T>}
                  </MenuItem>
                )}
              </MenuPopup>
            </Menu>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={refresh}
            disabled={busy}
            aria-label={gt`Refresh`}
          >
            <RefreshCwIcon />
          </Button>
        </div>
      </WorkspacePageHeader>
      <div
        {...workspaceAreaProps("conversation", 1, gt`Conversation`)}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      >
        {error && (
          <p role="alert" className="p-4 text-center text-sm text-destructive">
            {error}
          </p>
        )}
        {!detail && busy && (
          <p role="status" className="m-auto text-sm text-muted-foreground">
            <T>Loading…</T>
          </p>
        )}
        {!roomId && !busy && !error && <Inbox device={device} />}
        {room && selected && (
          <CoveContinue
            key={index}
            room={room}
            device={device}
            index={index}
            posts={detail.posts ?? []}
            pass={
              mine ? (
                <Popover>
                  <PopoverTrigger
                    render={<Button variant="ghost" size="sm" aria-label={gt`Pass control`} />}
                  >
                    <ArrowRightLeftIcon />
                  </PopoverTrigger>
                  <PopoverPopup side="top">
                    <div className="space-y-2">
                      <Textarea
                        rows={2}
                        value={note}
                        aria-label={gt`Handoff note`}
                        placeholder={gt`Handoff note`}
                        maxLength={8000}
                        onChange={(e) => setNote(e.target.value)}
                      />
                      <Button
                        size="sm"
                        disabled={!note.trim() || busy}
                        onClick={() => void passNote()}
                      >
                        <T>Pass control</T> → @{peer(room, device)}
                      </Button>
                    </div>
                  </PopoverPopup>
                </Popover>
              ) : null
            }
          />
        )}
      </div>
    </>
  );
}
