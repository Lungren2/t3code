import { create } from "zustand";
import * as Schema from "effect/Schema";
import { type CoveRoom } from "@t3tools/contracts/cove";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  getLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "../hooks/useLocalStorage";
import { coveRequest, type CoveDevice } from "./coveClient";

export const threadScope = (ref: ScopedThreadRef) =>
  JSON.stringify(["thread", ref.environmentId, ref.threadId]);
export type CoveTarget = { scope: string };
const Links = Schema.Record(
  Schema.String,
  Schema.Struct({ roomId: Schema.String, index: Schema.Number }),
);
type State = {
  device: CoveDevice | null | undefined;
  target: CoveTarget | null;
  links: typeof Links.Type;
  rooms: readonly CoveRoom[];
};
export const useCove = create<State>(() => ({
  device: undefined,
  target: null,
  links: {},
  rooms: [],
}));
export function openCove(target: CoveTarget) {
  useCove.setState({ target });
}
export function closeCove() {
  useCove.setState({ target: null });
}

const storageKey = (device: CoveDevice) => "cove:links:" + device.deviceId;
export function rememberDevice(device: CoveDevice | null) {
  const old = useCove.getState().device;
  if (old?.deviceId === device?.deviceId && old !== undefined) return;
  let links: typeof Links.Type = {};
  try {
    if (old) removeLocalStorageItem(storageKey(old));
    if (device) links = getLocalStorageItem(storageKey(device), Links) ?? {};
  } catch {
    /* A disabled or invalid local cache must not prevent pairing. */
  }
  useCove.setState({ device, links, rooms: [] });
}

// Only the local association survives a restart. No conversation, login or server title in storage.
function saveLinks(device: CoveDevice, links: typeof Links.Type, rooms: readonly CoveRoom[]) {
  if (useCove.getState().device !== device) return;
  useCove.setState({ links, rooms });
  try {
    setLocalStorageItem(storageKey(device), links, Links);
  } catch {
    /* Keep the live association for this window. */
  }
}

export function linkCove(
  device: CoveDevice,
  room: CoveRoom,
  bindings: readonly { scope: string; index: number }[],
) {
  const state = useCove.getState();
  const links = { ...state.links };
  for (const { scope, index } of bindings) {
    for (const [key, link] of Object.entries(links))
      if (link.roomId === room.id && link.index === index) delete links[key];
    links[scope] = { roomId: room.id, index };
  }
  saveLinks(device, links, [room, ...state.rooms.filter((r) => r.id !== room.id)]);
}

export function unlinkCove(device: CoveDevice, id: string) {
  const { links, rooms } = useCove.getState();
  saveLinks(
    device,
    Object.fromEntries(Object.entries(links).filter(([, v]) => v.roomId !== id)),
    rooms.filter((r) => r.id !== id),
  );
}

export async function refreshCove(device: CoveDevice) {
  const old = useCove.getState();
  const { rooms = [] } = await coveRequest(device, { type: "list" });
  // A share, reply or revocation that finished during this read wins.
  if (useCove.getState().rooms !== old.rooms) return;
  const ids = new Set(rooms.map((r) => r.id));
  saveLinks(
    device,
    Object.fromEntries(Object.entries(old.links).filter(([, v]) => ids.has(v.roomId))),
    rooms,
  );
}
