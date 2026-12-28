import type { ReactNode } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { groupChatKey } from "@t3tools/contracts/groupChat";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { motion, useReducedMotion } from "motion/react";
import { spring } from "../../lib/springs";
import { readLocalStorageValue, subscribeLocalStorageKey } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentPresentations } from "../../state/presentation";

import type { Story } from "./briefingModel";
import type { ReportOptions } from "./BriefingPreferences";
import { GroupPicture } from "../groupChat/GroupPicture";
import { GroupStory } from "./GroupStory";

// Read the same per-room cursor as useChatHead without marking a conversation seen.
const seenAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const storageKey = "group-chat:seen:" + key;
    get.addFinalizer(subscribeLocalStorageKey(storageKey, () => get.refreshSelf()));
    return readLocalStorageValue(storageKey, 0, Schema.Number);
  }),
);

const roomsAtom = Atom.make((get) => {
  const roomsByHost = [];
  const allowed = new Set<string>();
  for (const [host, config] of get(environmentPresentations.serverConfigsAtom)) {
    if (
      !config.settings.threadGroupsEnabled ||
      !config.environment.capabilities?.groupChat ||
      !get(orchestrationEnvironment.groupChat.permissionAtom(host))
    )
      continue;
    allowed.add(host);
    const heads = get(orchestrationEnvironment.groupChatHeads({ environmentId: host, input: {} }));
    const rooms = AsyncResult.getOrElse(heads, () => [])
      .filter((head) => head.room.startsWith("group:") && head.last > 0)
      .sort((a, b) => b.last - a.last);
    for (const { room, last, rewindSeq, preview } of rooms) {
      const key = JSON.stringify([host, room]);
      roomsByHost.push({
        key,
        host,
        room,
        rewindSeq,
        last,
        preview,
        label: config.environment.label,
        unread: last > get(seenAtom(key)),
      });
    }
  }
  return { roomsByHost, allowed };
});

export function useGroupRecaps(
  threads: readonly EnvironmentThreadShell[],
  stories: Story[],
  since: number,
) {
  const { roomsByHost, allowed } = useAtomValue(roomsAtom);
  const rooms = new Map(roomsByHost.map((head) => [head.key, head]));
  const now = `${useNowMinute()}:00Z`;
  const visible = new Map<string, { id: string; name: string }>();
  for (const thread of threads) {
    const { environmentId, group, archivedAt, deletedAt } = thread;
    if (!group || archivedAt || deletedAt || effectiveSnoozed(thread, { now })) continue;
    visible.set(JSON.stringify([environmentId, groupChatKey({ groupId: group.id })]), group);
  }
  const byRoom = new Map<string, Story[]>();
  for (const story of stories) {
    const { environmentId, group } = story.thread;
    if (!group) continue;
    const key = JSON.stringify([environmentId, groupChatKey({ groupId: group.id })]);
    const rows = byRoom.get(key) ?? [];
    rows.push(story);
    byRoom.set(key, rows);
  }
  // A group can work in its threads without ever posting to the room.
  for (const [key, rows] of byRoom) {
    const thread = rows[0]?.thread;
    if (!thread?.group || rooms.has(key) || !allowed.has(thread.environmentId)) continue;
    rooms.set(key, {
      key,
      host: thread.environmentId,
      room: groupChatKey({ groupId: thread.group.id }),
      last: 0,
      unread: false,
      preview: undefined,
      rewindSeq: undefined,
      label: "",
    });
  }
  const groups = Array.from(rooms.values())
    .flatMap((head) => {
      const group = visible.get(head.key);
      const rows = byRoom.get(head.key) ?? [];
      if (!group || (!rows.length && !head.unread && (head.preview?.at ?? 0) < since)) return [];
      const first = rows[0]?.kind;
      const rank =
        first && first !== "completed" && first !== "working" && first !== "waiting"
          ? 0
          : first === "completed"
            ? 1
            : head.unread
              ? 2
              : rows.length
                ? 3
                : 4;
      return [{ ...head, group, rows, rank }];
    })
    .sort((a, b) => a.rank - b.rank || (b.rows[0]?.at ?? 0) - (a.rows[0]?.at ?? 0));
  return groups;
}

export function GroupCatchUp({
  children,
  index,
  recap,
  options,
}: {
  children: ReactNode;
  index: number;
  options: ReportOptions;
  recap: ReturnType<typeof useGroupRecaps>[number];
}) {
  const reduced = useReducedMotion();
  return (
    <motion.section
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring.slow, delay: Math.min(index, 3) * 0.045 }}
      className="min-w-0 space-y-5"
    >
      <h2 className="flex items-center gap-4 border-b border-foreground/20 pb-5 font-serif text-3xl leading-tight tracking-tight wrap-anywhere @2xl:text-4xl @4xl:text-5xl">
        <span className="flex size-10 shrink-0 font-sans @2xl:size-12">
          <GroupPicture id={recap.group.id} name={recap.group.name} fill />
        </span>
        <bdi className="min-w-0">{recap.group.name}</bdi>
        <span
          aria-hidden
          className="ms-auto shrink-0 font-sans text-base font-medium tracking-widest text-foreground/60 tabular-nums"
        >
          {String(index + 1).padStart(2, "0")}
        </span>
      </h2>
      {children}
      <GroupStory
        hasThreadWork={recap.rows.some(
          ({ kind }) => kind === "completed" || kind === "working" || kind === "waiting",
        )}
        key={JSON.stringify([recap.rewindSeq, options])}
        host={recap.host}
        groupId={recap.group.id}
        options={options}
        last={recap.last}
      />
    </motion.section>
  );
}
