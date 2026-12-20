import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { groupChatKey } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useState, useRef } from "react";
import { motion, useInView, useReducedMotion } from "motion/react";
import { spring } from "../../lib/springs";
import { readLocalStorageValue, subscribeLocalStorageKey } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentPresentations } from "../../state/presentation";

import { InlineButton } from "../ui/button";
import { ArrowUpRightIcon } from "lucide-react";
import type { Story } from "./briefingModel";
import type { ReportOptions } from "./BriefingPreferences";
import { GroupStory } from "./GroupStory";
import { StoryLink, projectKey } from "./StoryLink";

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
  for (const [host, config] of get(environmentPresentations.serverConfigsAtom)) {
    if (
      !config.settings.threadGroupsEnabled ||
      !config.environment.capabilities?.groupChat ||
      !get(orchestrationEnvironment.groupChat.permissionAtom(host))
    )
      continue;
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
  return roomsByHost;
});

export function useGroupRecaps(
  threads: readonly EnvironmentThreadShell[],
  stories: Story[],
  since: number,
) {
  const rooms = useAtomValue(roomsAtom);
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
  const groups = rooms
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
  index,
  recap,
  labels,
  options,
}: {
  index: number;
  options: ReportOptions;
  recap: ReturnType<typeof useGroupRecaps>[number];
  labels: Map<string, string>;
}) {
  const { group, host, room, unread } = recap;
  const rows = recap.rows.filter(
    (r) => r.kind === "completed" || r.kind === "working" || r.kind === "waiting",
  );
  const [expanded, setExpanded] = useState(false);
  const gt = useGT();
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref, { once: true, margin: "180px" });
  const reduced = useReducedMotion();
  return (
    <motion.section
      ref={ref}
      initial={reduced ? false : { opacity: 0, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      transition={{ ...spring.slow, delay: Math.min(index, 3) * 0.045 }}
      className="min-w-0 space-y-4"
    >
      <Link
        to="/group-chat"
        search={{ host, room }}
        className="group inline-flex max-w-full items-center gap-2 text-xl @2xl:text-2xl font-semibold tracking-tight hover:underline underline-offset-4"
      >
        <h2 className="wrap-anywhere">{group.name}</h2>
        <ArrowUpRightIcon className="size-4 shrink-0 transition-transform spring-moderate motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5" />
      </Link>
      {index === 0 || inView ? (
        <GroupStory
          key={JSON.stringify([recap.rewindSeq, options])}
          host={host}
          groupId={group.id}
          options={options}
          last={recap.last}
          unread={unread}
        />
      ) : (
        <p className="line-clamp-2">{recap.preview?.text}</p>
      )}
      {rows.length > 0 && (
        <div className="space-y-3">
          <InlineButton aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? gt`Show less` : gt`Related threads`}
          </InlineButton>
          {expanded &&
            rows.map((story) => (
              <StoryLink
                key={story.thread.id}
                story={story}
                project={labels.get(projectKey(story.thread)) ?? recap.label}
                inGroup
              />
            ))}
        </div>
      )}
    </motion.section>
  );
}
