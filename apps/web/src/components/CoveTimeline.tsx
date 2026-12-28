import { useRef, type ComponentProps } from "react";
import { T } from "gt-react";
import { EnvironmentId, MessageId } from "@t3tools/contracts/baseSchemas";
import { type CovePost } from "@t3tools/contracts/cove";
import { MessagesTimeline } from "./chat/MessagesTimeline";
import { userMessageBubbleClass } from "./chat/TimelineRowParts";
import { useTheme } from "../hooks/useTheme";
import type { TimelineEntry } from "../session-logic";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
const empty = () => undefined;
// Nothing from a peer is an executable timeline item. Keep the normal list, lane and scroll
// behavior but never resolve markdown, attachment references or local commands for shared text.
export function CoveTimeline({
  inset = 0,
  posts,
  index,
  roomId,
}: {
  inset?: number;
  posts: readonly CovePost[];
  index: number;
  roomId: string;
}) {
  const list = useRef<TimelineProps["listRef"]["current"]>(null);
  const { resolvedTheme } = useTheme();
  const entries: TimelineEntry[] = [];
  const authors = new Map<string, { author: string; note: boolean; first: boolean }>();
  for (const post of posts) {
    let first = true;
    function append(text: string, role: "user" | "assistant", note = false) {
      const id = MessageId.make("shared:" + roomId + ":" + index + ":" + entries.length);
      // The protocol has order, not timestamps. No dates are shown or persisted.
      const createdAt = "";
      entries.push({
        id,
        kind: "message",
        createdAt,
        message: { id, role, text, runId: null, createdAt, updatedAt: createdAt, streaming: false },
      });
      authors.set(id, { author: post.author, note, first });
      first = false;
    }
    for (const message of post.messages ?? [])
      if (message.subject === index) append(message.text, message.role);
    if (post.text) append(post.text, "user", true);
  }
  if (!entries.length)
    return (
      <div className="m-auto text-sm text-muted-foreground">
        <T>No shareable conversation in this thread.</T>
      </div>
    );
  return (
    <MessagesTimeline
      isWorking={false}
      listRef={list}
      timelineEntries={entries}
      latestRun={null}
      runs={[]}
      turnDiffSummaries={[]}
      routeThreadKey={"cove:" + roomId + ":" + index}
      activeThreadEnvironmentId={EnvironmentId.make("cove")}
      onOpenThread={empty}
      supportsConversationRollback={false}
      onRevertToTurnCount={empty}
      isRevertingCheckpoint={false}
      onImageExpand={empty}
      markdownCwd={undefined}
      workspaceRoot={undefined}
      resolvedTheme={resolvedTheme}
      timestampFormat="locale"
      anchorMessageId={null}
      onAnchorReady={empty}
      onAnchorSizeChanged={empty}
      contentInsetEndAdjustment={inset}
      emptyPlaceholderInset={0}
      onIsAtEndChange={empty}
      liveFollowEnabled
      announceTurnStatus={false}
      renderSharedMessage={(m) => {
        const meta = authors.get(m.id);
        if (!meta) return null;
        return (
          <article className="pb-5" data-message-role={m.role}>
            {meta.first && (
              <div className="mb-5 mt-2 flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                <span className="font-medium">@{meta.author}</span>
                <span className="h-px flex-1 bg-border" />
              </div>
            )}
            {meta.note ? (
              <aside className="rounded-xl bg-muted/60 px-4 py-3 text-sm">
                <div className="mb-1 text-xs font-medium text-muted-foreground">
                  <T>Handoff note</T> · @{meta.author}
                </div>
                <p className="whitespace-pre-wrap wrap-anywhere select-text">{m.text}</p>
              </aside>
            ) : m.role === "user" ? (
              <div className="flex justify-end">
                <div className={userMessageBubbleClass()} data-user-message-bubble="">
                  <p className="whitespace-pre-wrap wrap-anywhere select-text">{m.text}</p>
                </div>
              </div>
            ) : (
              <p className="whitespace-pre-wrap wrap-anywhere select-text leading-relaxed">
                {m.text}
              </p>
            )}
          </article>
        );
      }}
    />
  );
}
