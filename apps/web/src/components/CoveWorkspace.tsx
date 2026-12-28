import { useEffect, lazy, Suspense, useState } from "react";
import { T, useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import {
  UsersIcon,
  ArrowRightLeftIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  GitBranchIcon,
} from "lucide-react";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type CoveRoom } from "@t3tools/contracts/cove";
import { Button } from "./ui/button";
import { Dialog, DialogPopup, DialogTitle, DialogHeader, DialogPanel } from "./ui/dialog";
import { Popover, PopoverTrigger, PopoverPopup } from "./ui/popover";
import { useSidebar } from "./ui/sidebar";
import { coveDeviceStore } from "../connection/coveClient";
import {
  useCove,
  rememberDevice,
  refreshCove,
  closeCove,
  threadScope,
} from "../connection/coveWorkspace";
const Pass = lazy(() => import("./settings/CoveExchange").then((m) => ({ default: m.CovePass })));
const Panel = lazy(() =>
  import("./settings/CoveRemoteSettings").then((module) => ({ default: module.CovePanel })),
);

export function CoveWorkspace() {
  const target = useCove((s) => s.target);
  const device = useCove((s) => s.device);
  const { isMobile, setOpenMobile } = useSidebar();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restore this browser's paired identity, not any conversation.
  useEffect(() => {
    let active = true;
    void coveDeviceStore().then(
      (value) => {
        if (active && useCove.getState().device === undefined) rememberDevice(value);
      },
      () => {
        if (active && useCove.getState().device === undefined) rememberDevice(null);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the mobile sidebar's focus trap before the sheet opens.
  useEffect(() => {
    if (target && isMobile) setOpenMobile(false);
  }, [target, isMobile, setOpenMobile]);

  return (
    <Dialog
      open={!!target}
      onOpenChange={(v) => {
        if (!v) closeCove();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            {!device ? (
              <T>Pair device</T>
            ) : target?.scope?.startsWith('["group"') ? (
              <T>Invite collaborator</T>
            ) : (
              <T>Share via Cove</T>
            )}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {target && (
            <Suspense fallback={<T>Loading…</T>}>
              <Panel target={target} />
            </Suspense>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

export function CovePeople({ room }: { room: CoveRoom }) {
  return (
    <span className="flex shrink-0 -space-x-1" aria-hidden>
      {[room.owner, room.recipient].map((login) => (
        <span
          key={login}
          className="grid size-6 place-items-center rounded-full bg-secondary text-2xs font-semibold text-secondary-foreground ring-2 ring-background last:bg-primary last:text-primary-foreground"
        >
          {login[0]?.toUpperCase()}
        </span>
      ))}
    </span>
  );
}
export type CoveGit = {
  isRepo: boolean;
  refName: string | null;
  hasUpstream: boolean;
  aheadCount: number;
  behindCount: number;
  hasWorkingTreeChanges: boolean;
};
export function CoveThread({
  threadRef,
  composer = false,
  git,
}: {
  threadRef: ScopedThreadRef;
  composer?: boolean;
  git?: CoveGit | null | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [passing, setPassing] = useState(false);
  const link = useCove((s) => s.links[threadScope(threadRef)]);
  const room = useCove((s) => s.rooms.find((r) => r.id === link?.roomId));
  const device = useCove((s) => s.device);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only metadata, on returning to a linked thread. Never fetch transcripts on focus.
  useEffect(() => {
    if (!link || !device || composer) return;
    const refresh = () => {
      void refreshCove(device).catch(() => undefined);
    };
    if (!useCove.getState().rooms.some((r) => r.id === link.roomId)) refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [link, device, composer]);
  if (!device || !link) return null;
  const mine = room?.next === device.login;
  const peer = room && (room.owner === device.login ? room.recipient : room.owner);

  const view = () =>
    void navigate({ to: "/shared", search: { room: link.roomId, index: link.index } });
  if (composer) {
    if (!room || !mine) return null;
    return (
      <div className="mb-1 flex items-center justify-end text-xs">
        <Popover key={room.id + ":" + room.revision} open={passing} onOpenChange={setPassing}>
          <PopoverTrigger render={<Button variant="ghost" size="sm" />}>
            <ArrowRightLeftIcon />
            <T>Pass control</T>
            <span className="max-w-32 truncate text-muted-foreground">@{peer}</span>
          </PopoverTrigger>
          <PopoverPopup align="end" side="top">
            <div className="w-80 max-w-full">
              <Suspense fallback={<T>Loading…</T>}>
                <Pass
                  device={device}
                  room={room}
                  index={link.index}
                  scope={threadScope(threadRef)}
                  done={() => setPassing(false)}
                />
              </Suspense>
            </div>
          </PopoverPopup>
        </Popover>
        <Button variant="ghost" size="sm" onClick={view}>
          <T>Continue locally</T>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1 [-webkit-app-region:no-drag]">
      {git?.isRepo && (
        <span className="hidden items-center gap-1 text-xs text-muted-foreground lg:flex">
          <GitBranchIcon className="size-3" />
          <span className="max-w-28 truncate">{git.refName}</span>
          {git.hasUpstream ? (
            <>
              <ArrowUpIcon className="size-3" />
              {git.aheadCount}
              <ArrowDownIcon className="size-3" />
              {git.behindCount}
            </>
          ) : (
            <T>No upstream</T>
          )}
          {git.hasWorkingTreeChanges && <span aria-label={gt`Uncommitted changes`}>●</span>}
        </span>
      )}
      <Button
        size="sm"
        variant="ghost"
        aria-label={peer ? gt`Shared threads` + " · @" + peer : gt`Shared threads`}
        onClick={view}
      >
        {room ? <CovePeople room={room} /> : <UsersIcon />}
        <span className="hidden sm:inline">
          {room ? mine ? <T>Your turn</T> : "@" + room.next : <T>Shared threads</T>}
        </span>
      </Button>
    </div>
  );
}
