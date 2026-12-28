import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type GroupChatRoom,
  type GroupChatResult,
  type GroupChatInput,
  type GroupChatMessage,
} from "@t3tools/contracts/groupChat";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { UsersIcon, InboxIcon, ArrowUpRightIcon } from "lucide-react";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { isElectron } from "../../env";
import { observeResize } from "../../lib/observeResize";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useVisibleThreadShells } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ScrollToEndButton } from "../chat/TimelineOverlays";
import { useChatCommand, useChatHead, useOpenConversation } from "./useGroupChat";
import { useGroupReasoning } from "./useGroupReasoning";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { insertMessages, quoteFrom } from "../messageMotion";
import { revealConversation } from "../conversationMotion";

import { ConversationMessage } from "./ConversationMessage";
import { FavoriteProvider } from "./FavoriteStar";
import { InboxFavorite, useInboxFavorites } from "./InboxFavorites";
import { ForwardDialog } from "./ChatActions";
import { editIn, GroupComposer, replyIn, useEditingGroupMessage } from "./GroupComposer";
import { GroupVoiceProvider } from "./GroupVoicePlayer";
import { GroupProfile } from "./GroupProfile";
import { GroupPicture, useGroupPictureMenu } from "./GroupPicture";
import {
  ConversationPresence,
  conversationPresence,
  MemberActivity,
  typingMembers,
} from "./ConversationPresence";
import { spring } from "~/lib/springs";

function merge(old: readonly GroupChatMessage[], incoming: readonly GroupChatMessage[]) {
  const map = new Map(old.map((m) => [m.seq, m]));
  for (const m of incoming) map.set(m.seq, m);
  return [...map.values()].toSorted((a, b) => a.seq - b.seq);
}

const shortDate = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});
interface RoomProps {
  environmentId: EnvironmentId;
  room: GroupChatRoom;
}

type RoomMembers = NonNullable<GroupChatResult["members"]>;

function GroupMemberMenu({
  names,
  members,
  responding,
  openThread,
}: {
  names: ReadonlyMap<ThreadId, string>;
  members: RoomMembers;
  responding: ReturnType<typeof conversationPresence>;
  openThread: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const prefix = useId();
  const [expanded, setExpanded] = useState(false);
  const requests = new Map<ThreadId, NonNullable<RoomMembers[number]["responsibility"]>>();
  for (const member of members) {
    if (member.responsibility) requests.set(member.id, member.responsibility);
  }
  const showRequests = expanded && requests.size > 0;
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="sm" aria-label={gt`Group members`} />}
      >
        <UsersIcon />
        {names.size}
      </MenuTrigger>
      <MenuPopup align="end" className={showRequests ? "max-h-[65dvh] w-96" : "max-h-72 max-w-80"}>
        {requests.size > 0 && (
          <>
            <MenuCheckboxItem
              variant="switch"
              closeOnClick={false}
              checked={expanded}
              onCheckedChange={setExpanded}
            >
              <T>Show requests and replies</T>
            </MenuCheckboxItem>
            <MenuSeparator />
          </>
        )}
        {Array.from(names, ([id, name], index) => {
          const request = showRequests && requests.get(id);
          const descriptionId = prefix + index;
          const responder = responding.get(id);
          return (
            <Fragment key={id}>
              <MenuItem
                aria-describedby={request ? descriptionId : undefined}
                onClick={() => openThread(id)}
              >
                {responder && <MemberActivity responder={responder} />}
                <span
                  className={
                    showRequests
                      ? "min-w-0 flex-1 font-medium wrap-anywhere"
                      : "min-w-0 flex-1 truncate"
                  }
                >
                  {name}
                </span>
                <ArrowUpRightIcon />
              </MenuItem>
              {request && (
                <dl id={descriptionId} className="grid gap-1 px-2 pt-1 pb-3 text-sm wrap-anywhere">
                  <dt className="text-xs font-medium text-muted-foreground">
                    <T>What you asked for</T>
                  </dt>
                  <dd dir="auto" className="leading-relaxed whitespace-pre-wrap">
                    {request.text}
                  </dd>
                  <dt className="mt-1 text-xs font-medium text-muted-foreground">
                    <T>Their reply</T>
                  </dt>
                  {request.response ? (
                    <dd dir="auto" className="leading-relaxed whitespace-pre-wrap">
                      {request.response.text}
                    </dd>
                  ) : (
                    <dd className="text-muted-foreground">
                      <T>No linked reply</T>
                    </dd>
                  )}
                </dl>
              )}
            </Fragment>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}

export function GroupChatPage(props: RoomProps) {
  const snapshot = useChatHead(props.environmentId, props.room);
  // A rewind invalidates every cached page, including any older reads still in flight.
  const history = (
    <RoomHistory key={snapshot.head?.rewindSeq ?? 0} {...props} snapshot={snapshot} />
  );
  return "groupId" in props.room ? (
    <FavoriteProvider {...props}>{history}</FavoriteProvider>
  ) : (
    history
  );
}

function RoomHistory({
  environmentId,
  room,
  snapshot,
}: RoomProps & { snapshot: ReturnType<typeof useChatHead> }) {
  const gt = useGT(),
    m = useMessages();
  const groupId = "groupId" in room ? room.groupId : null;
  const threadId = "threadId" in room ? room.threadId : null;
  const run = useChatCommand(environmentId);
  const open = useOpenConversation();
  const navigate = useNavigate();
  const { enabled, head, seen, setSeen, error: streamError } = snapshot;
  const editing = useEditingGroupMessage(environmentId, room);
  const canPost = useAtomValue(orchestrationEnvironment.groupChat.permissionAtom(environmentId));
  const threads = useVisibleThreadShells().filter(
    (t) => t.environmentId === environmentId && t.archivedAt === null,
  );
  const members = threads.filter((t) => (groupId ? t.group?.id === groupId : t.id === threadId));
  const applyReasoning = useGroupReasoning(environmentId, members);
  const pin = groupId && enabled ? head?.pinnedThreadId : null;
  if (pin) members.sort((a, b) => Number(b.id === pin) - Number(a.id === pin));
  const pinned = members.find((t) => t.id === pin);
  const membersById = new Map(members.map((thread) => [thread.id, thread] as const));
  const responding = conversationPresence(
    membersById,
    enabled && !streamError ? head?.responding : undefined,
  );
  const working = typingMembers(responding);
  const picture = useGroupPictureMenu(groupId ?? "");
  const group = groupId ? members[0]?.group : null;
  const title =
    group?.name ??
    members[0]?.dmName ??
    members[0]?.title ??
    (groupId ? gt`Group chat` : gt`Thread inbox`);
  const [messages, setMessages] = useState<GroupChatMessage[]>([]);
  const [voiceNotes, setVoiceNotes] = useState(false);
  const [historyEnd, setHistoryEnd] = useState<number | null>(null);
  const [older, setOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forward, setForward] = useState<GroupChatMessage | null>(null);
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [extra, setExtra] = useState<RoomMembers>([]);
  const names = new Map(members.map((t) => [t.id, t.dmName ?? t.title]));
  for (const t of extra) if (!names.has(t.id)) names.set(t.id, t.title);
  const viewport = useRef<HTMLDivElement>(null);
  const sticky = useRef(true);
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const previousTail = useRef<Element | null>(null);
  const offset = useRef<number | null>(null);
  const openThread = (id: ThreadId) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, id)),
    });
  const failed = (cause: unknown) =>
    thrownErrorMessage(cause, m) ?? gt`Could not update the conversation.`;
  const version = head?.version;

  const favorites = useInboxFavorites(
    environmentId,
    enabled ? threadId : null,
    head?.favoriteVersion ?? 0,
    run,
    failed,
  );
  const notes = messages.map((message) => ({
    message,
    at: message.at,
    date: shortDate.format(message.at),
  }));
  const byId = new Map(messages.map((message) => [message.id, message]));
  const timeline = favorites.rows.length
    ? [
        ...notes,
        ...favorites.rows.map((favorite) => ({
          favorite,
          at: favorite.savedAt,
          date: shortDate.format(favorite.savedAt),
        })),
      ].toSorted((a, b) => a.at - b.at)
    : notes;

  const load = useEffectEvent(() => run({ room, action: { type: "read", omitWork: true } }));
  const received = useEffectEvent(
    (result: Awaited<ReturnType<typeof run>>, requested: number | undefined) => {
      if (requested !== version) return;
      setLoading(false);
      setError(null);
      setExtra(result.members ?? []);
      setVoiceNotes(result.voiceNotes === true);
      setMessages((prev) => merge(prev, result.messages));
      if (loading) setOlder(result.more);
      const last = result.messages.at(-1)?.seq ?? 0;
      setHistoryEnd((end) => end ?? last);
      if (last > seen && sticky.current) setSeen(last);
    },
  );
  const readError = useEffectEvent((cause: unknown) => {
    setError(failed(cause));
    setLoading(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconcile the open room with server changes and reconnects
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void load().then(
      (result) => {
        if (active) received(result, version);
      },
      (cause) => {
        if (active) readError(cause);
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, version]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reveal a room once when its initial history arrives, never on subsequent reads.
  useLayoutEffect(() => {
    if (historyEnd === null || !viewport.current) return;
    const reveal = revealConversation(viewport.current);
    return () => reveal?.cancel();
  }, [historyEnd]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opening the sidebar rewraps messages without a scroll event. Keep the tail pinned only for readers following it.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    return observeResize(el.firstElementChild ? [el, el.firstElementChild] : el, () => {
      if (sticky.current) el.scrollTop = el.scrollHeight;
      else if (el.scrollHeight - el.clientHeight - el.scrollTop < 60) {
        sticky.current = true;
        setAwayFromEnd(false);
      }
    });
  }, []);

  const newest = useRef<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- preserve scroll position when older messages are prepended
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || (!timeline.length && !working.length)) return;
    const tail = el.firstElementChild?.lastElementChild ?? null;
    const previous = previousTail.current;
    previousTail.current = tail;
    const priorSeq = newest.current ?? historyEnd;
    const last = messages.at(-1)?.seq;
    newest.current = last ?? null;
    if (offset.current !== null) {
      el.scrollTop = el.scrollHeight - offset.current;
      offset.current = null;
    } else if (sticky.current) {
      const before = el.scrollTop;
      el.scrollTop = el.scrollHeight;
      const distance = el.scrollTop - before;
      const added: HTMLElement[] = [];
      if (priorSeq !== null && last !== undefined && last > priorSeq) {
        for (let i = messages.length - 1; i >= 0; i--) {
          const message = messages[i]!;
          if (message.seq <= priorSeq) break;
          const row = el.querySelector<HTMLElement>(
            `[data-chat-message="${CSS.escape(message.id)}"]`,
          );
          if (row) added.push(row);
        }
      }
      insertMessages(el, previous !== tail ? previous : null, distance, added);
    }
  }, [timeline, working.length, historyEnd, messages]);
  const earlier = async () => {
    const before = messages[0]?.seq;
    if (moreBusy) return;
    setMoreBusy(true);
    try {
      if (
        favorites.more &&
        (!older || !before || (favorites.rows.at(-1)?.savedAt ?? 0) >= messages[0]!.at)
      ) {
        await favorites.earlier();
        const el = viewport.current;
        if (el) offset.current = el.scrollHeight - el.scrollTop;
        return;
      }
      if (!before) return;
      const result = await run({ room, action: { type: "read", before } });
      const el = viewport.current;
      if (el) offset.current = el.scrollHeight - el.scrollTop;
      setOlder(result.more);
      setMessages((prev) => merge(prev, result.messages));
    } catch (cause) {
      setError(failed(cause));
    } finally {
      setMoreBusy(false);
    }
  };
  const write = async (action: GroupChatInput["action"]) => {
    const result = await run({ room, action });
    const posting = action.type === "post" || action.type === "introduce";
    if (posting) {
      sticky.current = true;
      setAwayFromEnd(false);
    }
    if (action.type === "post" && action.edit) {
      const original = messages.find((message) => message.id === action.edit?.id);
      setMessages((prev) =>
        merge(
          original ? prev.filter((message) => message.seq < original.seq) : [],
          result.messages,
        ),
      );
    } else {
      setMessages((prev) => merge(prev, result.messages));
    }
    if (posting && result.messages[0]) setSeen(result.messages[0].seq);
  };
  const jump = (id: string) => {
    const match = Array.from(
      viewport.current?.querySelectorAll<HTMLElement>("[data-chat-message]") ?? [],
    ).find((el) => el.dataset.chatMessage === id);
    if (match) {
      const reduced = match.ownerDocument.defaultView?.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      match.scrollIntoView({ block: "nearest", behavior: reduced ? "instant" : "smooth" });
      match.animate(
        [
          { backgroundColor: "color-mix(in srgb, var(--primary) 20%, transparent)" },
          { backgroundColor: "transparent" },
        ],
        {
          duration: spring.slow.exit.duration * 1000,
          delay: spring.slow.duration * 1000,
          fill: "backwards",
        },
      );
      match.focus({ preventScroll: true });
    } else
      toastManager.add({
        type: "info",
        title: gt`The original is in older history or another chat.`,
      });
  };
  return (
    <GroupProfile>
      <SidebarInset
        data-group-conversation=""
        role="main"
        className="flex h-dvh min-h-0 flex-col overflow-hidden overscroll-y-none"
      >
        <WorkspacePageHeader
          data-chat-header
          electron={isElectron}
          className={groupId ? "min-w-0 gap-2.5 pl-1 pr-2" : "min-w-0 gap-2.5 pr-2"}
        >
          {groupId ? (
            <Menu>
              <MenuTrigger
                data-group-picture=""
                render={
                  <button
                    type="button"
                    className="flex aspect-square h-[calc(100%-8px)] shrink-0 cursor-pointer items-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-safe:transition-transform motion-safe:spring-fast motion-safe:active:scale-95 [-webkit-app-region:no-drag]"
                  />
                }
                aria-label={gt`Change group picture`}
              >
                <GroupPicture id={groupId} name={title} fill />
              </MenuTrigger>
              <MenuPopup align="start">{picture.items}</MenuPopup>
            </Menu>
          ) : (
            <InboxIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <h1 className="truncate text-sm font-semibold">{title}</h1>
            {groupId && picture.picker}
          </div>
          <div className="ms-auto flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
            {groupId ? (
              <GroupMemberMenu
                names={names}
                members={enabled && !streamError && !error ? extra : []}
                responding={responding}
                openThread={openThread}
              />
            ) : threadId ? (
              <Button variant="outline" size="sm" onClick={() => openThread(threadId)}>
                <T>Open thread</T>
                <ArrowUpRightIcon />
              </Button>
            ) : null}
          </div>
        </WorkspacePageHeader>
        <div className="@container flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col @3xl:flex-row">
            <div
              {...workspaceAreaProps("conversation", 1, gt`Conversation`)}
              className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background conversation-width"
            >
              <GroupVoiceProvider
                key={JSON.stringify([environmentId, room])}
                environmentId={environmentId}
                messages={messages}
              >
                <div className="relative flex min-h-0 flex-1 flex-col">
                  <div
                    className="chat-composer-lane messages-timeline-scroll topbar-scroll-fade min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain scrollbar-gutter-both [overflow-anchor:none]"
                    ref={viewport}
                    tabIndex={-1}
                    data-workspace-focus-default
                    onScroll={(e) => {
                      const el = e.currentTarget;
                      const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
                      if (atEnd !== sticky.current) {
                        sticky.current = atEnd;
                        setAwayFromEnd(!atEnd);
                      }
                      if (sticky.current && head && head.last > seen) setSeen(head.last);
                    }}
                  >
                    <div
                      className="chat-content-lane flex min-h-full flex-col gap-3 pt-(--workspace-titlebar-scroll-fade-height) pb-4"
                      role="log"
                      aria-label={title}
                    >
                      {(older || favorites.more) && (
                        <Button
                          className="self-center"
                          size="xs"
                          variant="outline"
                          onClick={() => void earlier()}
                          disabled={moreBusy}
                        >
                          <T>Earlier messages</T>
                        </Button>
                      )}
                      {!enabled ? (
                        <p className="m-auto max-w-sm text-center text-sm text-foreground">
                          <T>
                            Connect to a server with group chat and enable Thread groups in Settings
                            → Labs.
                          </T>
                        </p>
                      ) : loading || favorites.loading ? (
                        <p className="m-auto text-sm text-foreground">
                          <T>Loading messages…</T>
                        </p>
                      ) : !timeline.length && !error && !favorites.error ? (
                        <div className="m-auto max-w-sm text-center">
                          <h2 className="mb-2 text-base font-semibold">
                            {groupId ? gt`Start the conversation` : gt`Thread inbox`}
                          </h2>
                          <p className="text-sm text-foreground/90">
                            {groupId
                              ? gt`Use @ to notify a thread, @all for everyone or /member to introduce someone.`
                              : gt`Forwarded messages and private replies stay here. Mention the thread to notify it.`}
                          </p>
                        </div>
                      ) : null}
                      {timeline.map((entry, index) => {
                        const day = timeline[index - 1]?.date !== entry.date && (
                          <time
                            dateTime={new Date(entry.at).toISOString()}
                            className="self-center rounded-full bg-card px-3 py-1 text-xs font-medium text-foreground/90 shadow-xs ring-1 ring-inset ring-foreground/10"
                          >
                            {entry.date}
                          </time>
                        );
                        if ("favorite" in entry)
                          return (
                            <Fragment key={`saved:${entry.favorite.seq}`}>
                              {day}
                              <InboxFavorite
                                environmentId={environmentId}
                                row={entry.favorite}
                                remove={favorites.remove}
                              />
                            </Fragment>
                          );
                        const { message } = entry;
                        const previous = timeline[index - 1];
                        const continued =
                          !!previous &&
                          !day &&
                          "message" in previous &&
                          previous.message.author.threadId === message.author.threadId;
                        return (
                          <Fragment key={`post:${message.id}`}>
                            {day}
                            <ConversationMessage
                              continued={continued}
                              quotedImage={
                                message.reply
                                  ? byId.get(message.reply.id)?.attachments?.[0]
                                  : undefined
                              }
                              environmentId={environmentId}
                              room={room}
                              message={message}
                              sender={
                                groupId && message.author.threadId
                                  ? membersById.get(message.author.threadId)
                                  : undefined
                              }
                              names={names}
                              group={groupId !== null}
                              onOpen={openThread}
                              onJump={jump}
                              onEdit={
                                enabled && canPost && !editing
                                  ? () => editIn(environmentId, room, message, names)
                                  : undefined
                              }
                              onReply={
                                editing
                                  ? undefined
                                  : () => {
                                      quoteFrom(
                                        viewport.current?.querySelector<HTMLElement>(
                                          `[data-chat-message="${CSS.escape(message.id)}"] .conversation-bubble`,
                                        ),
                                      );
                                      replyIn(environmentId, room, { room, message });
                                      editorRef.current?.focusAtEnd();
                                    }
                              }
                              onPrivate={(id) => {
                                replyIn(environmentId, { threadId: id }, { room, message });
                                open(environmentId, { threadId: id });
                              }}
                              onForward={() => setForward(message)}
                              react={(emoji) =>
                                void write({ type: "react", id: message.id, emoji }).catch(
                                  (cause) =>
                                    toastManager.add({ type: "error", title: failed(cause) }),
                                )
                              }
                            />
                          </Fragment>
                        );
                      })}
                      <ConversationPresence ordered={working} members={membersById} />
                    </div>
                  </div>
                  {awayFromEnd && (
                    <ScrollToEndButton
                      bottom={0}
                      summary={null}
                      onScrollToEnd={() => {
                        const el = viewport.current;
                        if (!el) return;
                        const reduced = el.ownerDocument.defaultView?.matchMedia(
                          "(prefers-reduced-motion: reduce)",
                        ).matches;
                        el.scrollTo({
                          top: el.scrollHeight,
                          behavior: reduced ? "instant" : "smooth",
                        });
                      }}
                    />
                  )}
                </div>
                {(error || favorites.error || streamError) && (
                  <p role="alert" className="mx-auto p-2 text-sm text-destructive-foreground">
                    {error ?? favorites.error ?? streamError}
                  </p>
                )}
                {enabled && canPost && (
                  <div {...workspaceAreaProps("composer", 2)} className="shrink-0">
                    <GroupComposer
                      key={JSON.stringify([environmentId, room])}
                      environmentId={environmentId}
                      room={room}
                      names={names}
                      send={write}
                      voiceNotes={voiceNotes}
                      applyReasoning={applyReasoning}
                      previewEdit={async (id) => {
                        const result = await run({ room, action: { type: "previewEdit", id } });
                        if (!result.editPreview)
                          throw new Error(gt`Could not update the conversation.`);
                        return result.editPreview;
                      }}
                      editorRef={editorRef}
                      members={members}
                      pinned={pinned}
                    />
                  </div>
                )}
              </GroupVoiceProvider>
            </div>
          </div>
        </div>
        {forward && (
          <ForwardDialog
            environmentId={environmentId}
            source={{ room, message: forward }}
            close={() => setForward(null)}
          />
        )}
      </SidebarInset>
    </GroupProfile>
  );
}
