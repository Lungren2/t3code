import type {
  EnvironmentId,
  GroupChatResult,
  GroupChatMessage,
  GroupBriefing,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState, useEffect, useEffectEvent } from "react";
import { useChatCommand } from "../groupChat/useGroupChat";
import { InlineButton } from "../ui/button";
import ChatMarkdown from "../ChatMarkdown";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { spring } from "../../lib/springs";
import { ChevronDownIcon } from "lucide-react";
import type { ReportOptions } from "./BriefingPreferences";
import { ReportFigure } from "./ReportFigure";

const clock = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
type Message = GroupChatMessage;

function Sources({
  host,
  posts,
  label,
  paragraph,
}: {
  host: EnvironmentId;
  posts: readonly Message[];
  label: string;
  paragraph?: { text: string; number: number };
}) {
  const reduced = useReducedMotion();
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const toggle = (
    <button
      type="button"
      onClick={() => setExpanded(!expanded)}
      aria-expanded={expanded}
      aria-label={label}
      className={
        paragraph
          ? "cursor-pointer px-1 align-super text-base leading-none text-info-foreground hover:underline"
          : "inline-flex max-w-full cursor-pointer items-center gap-1 text-base text-info-foreground hover:underline"
      }
    >
      {paragraph ? (
        <bdi>[{paragraph.number}]</bdi>
      ) : (
        <>
          <span>{label}</span>
          <motion.span
            animate={{ rotate: expanded ? 180 : 0 }}
            transition={reduced ? { duration: 0 } : spring.moderate}
          >
            <ChevronDownIcon className="size-4" />
          </motion.span>
        </>
      )}
    </button>
  );
  return (
    <>
      {paragraph ? (
        <p dir="auto" className="wrap-anywhere">
          <EvidenceText host={host} posts={posts} text={paragraph.text} />
          {toggle}
        </p>
      ) : (
        toggle
      )}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            className="clear-both overflow-hidden"
            initial={{ height: reduced ? "auto" : 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            transition={reduced ? { duration: 0 } : spring.slow}
            exit={{
              height: reduced ? "auto" : 0,
              opacity: 0,
              transition: reduced ? { duration: 0 } : spring.slow.exit,
            }}
          >
            <div className="my-3 space-y-4 border-s border-foreground/25 ps-4">
              {posts.map((m) => (
                <article key={m.id} className="space-y-1 text-base wrap-anywhere">
                  <div className="flex flex-wrap items-center gap-2 text-base text-foreground/75">
                    <bdi className="font-semibold text-foreground">
                      {m.author.threadId ? m.author.title : gt`You`}
                    </bdi>
                    {m.reply && (
                      <span>{gt`replied to ${{ name: m.reply.author.threadId ? m.reply.author.title : gt`You` }}`}</span>
                    )}
                    <time dateTime={new Date(m.at).toISOString()}>{clock.format(m.at)}</time>
                  </div>
                  {!m.imageOnly && (
                    <ChatMarkdown
                      text={m.text}
                      cwd={undefined}
                      environmentId={host}
                      parseRawHtml={false}
                    />
                  )}
                  {!!m.attachments?.length && <ReportFigure host={host} message={m} />}
                </article>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function Paragraph({
  host,
  images,
  children,
}: {
  host: EnvironmentId;
  images: readonly Message[];
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <div className="space-y-6">
      {children}
      {images.length > 0 && (
        <motion.div
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring.slow}
          className="space-y-6"
        >
          {images.map((m) => (
            <ReportFigure key={m.id} host={host} message={m} />
          ))}
        </motion.div>
      )}
    </div>
  );
}

// Generated prose is inert. Reuse only literal Markdown links from the cited
// group posts so a model cannot introduce a new destination.
function EvidenceText({
  host,
  posts,
  text,
}: {
  host: EnvironmentId;
  posts: readonly Message[];
  text: string;
}) {
  for (const post of posts) {
    for (const match of post.text.matchAll(/(?<!!)\[([^[\]\n]{4,90})\]\(https?:\/\/[^\s()]+\)/gu)) {
      const label = match[1];
      if (!label) continue;
      const start = text.indexOf(label);
      if (start < 0) continue;
      return (
        <>
          {text.slice(0, start)}
          <ChatMarkdown
            inline
            text={match[0]}
            cwd={undefined}
            environmentId={host}
            parseRawHtml={false}
          />
          {text.slice(start + label.length)}
        </>
      );
    }
  }
  return text;
}

function resolveSections(
  report: GroupBriefing | undefined,
  posts: readonly Message[],
  seq: number,
) {
  if (!report || report.throughSeq !== seq) return;
  const illustrated = new Set<string>();

  const sections = [];
  for (const section of report.sections) {
    const sources = posts.filter((post) => section.sourceIds.includes(post.id));
    if (!sources.length || sources.length !== section.sourceIds.length) return;
    const images = sources.filter((post) => post.attachments?.length && !illustrated.has(post.id));
    for (const m of images) illustrated.add(m.id);
    sections.push({ text: section.text, sources, images });
  }
  return sections;
}

type Props = {
  host: EnvironmentId;
  groupId: string;
  options: ReportOptions;
  last: number;
  unread: boolean;
};
export function GroupStory({ host, groupId, options, last, unread }: Props) {
  const { since, preferences, today, yesterday, automatic } = options;
  const run = useChatCommand(host);
  const [snapshot, setSnapshot] = useState<GroupChatResult | null>();
  const gt = useGT();
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<"idle" | "writing" | "failed">("idle");
  const generate = async (page: GroupChatResult) => {
    setPhase("writing");
    const result = await run({
      room: { groupId },
      action: { type: "briefing", since, today, yesterday, preferences },
    }).catch(() => null);
    const report = result?.briefing;
    const seq = page.messages.at(-1)?.seq ?? 0;
    if (
      !report ||
      !resolveSections(
        report,
        page.messages.filter((m) => m.at >= since),
        seq,
      )
    ) {
      setPhase("failed");
      return;
    }
    setSnapshot({ ...page, briefing: report });
    setPhase("idle");
  };
  const load = (signal?: AbortSignal) => {
    return run({
      room: { groupId },
      action: {
        type: "read",
        briefingSince: since,
        briefingPreferences: preferences,
        briefingToday: today,
        briefingYesterday: yesterday,
      },
    })
      .catch(() => null)
      .then((page) => {
        if (signal?.aborted) return;
        setSnapshot(page);
        if (
          page?.briefingSupported &&
          automatic &&
          !page.briefing &&
          !document.hidden &&
          (page.messages.at(-1)?.seq ?? 0) >= last &&
          page.messages.some((m) => m.at >= since && !m.mentionOnly && m.author.threadId)
        ) {
          void generate(page);
        }
      });
  };
  const read = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The parent keys a single page read by room, rollback revision and report settings.
  useEffect(() => {
    const controller = new AbortController();
    void read(controller.signal);
    return () => controller.abort();
  }, []);
  const refresh = () => {
    setPhase("idle");
    setSnapshot(undefined);
    void load();
  };
  if (snapshot === undefined)
    return (
      <p role="status" className="text-sm text-foreground/70">
        <T>Loading conversation…</T>
      </p>
    );
  if (!snapshot)
    return (
      <InlineButton onClick={refresh}>
        <T>Retry conversation</T>
      </InlineButton>
    );
  const recent = snapshot.messages.filter((m) => m.at >= since && !m.mentionOnly);
  const older = unread && !recent.length;
  const posts = older ? snapshot.messages.slice(-1).filter((m) => !m.mentionOnly) : recent;
  const seq = snapshot.messages.at(-1)?.seq ?? 0;
  const updated = last > seq;
  const sections = updated ? undefined : resolveSections(snapshot.briefing, recent, seq);
  const latest = posts.findLast((m) => m.author.threadId || m.attachments?.length) ?? posts.at(-1);

  const lead = latest?.imageOnly
    ? (posts.find((m) => m.id === latest.reply?.id) ?? latest)
    : latest;
  const visual = posts.findLast(
    (m) =>
      m.attachments?.length && (m === lead || m.reply?.id === lead?.id || lead?.reply?.id === m.id),
  );
  const decisions = snapshot.work?.items.filter(
    (item) =>
      item.kind === "decision" &&
      item.status === "accepted" &&
      recent.some((m) => m.id === item.sourceMessageId),
  );
  const eligible = recent.some((m) => m.author.threadId);
  return (
    <div className="space-y-5">
      {updated && (
        <InlineButton disabled={phase === "writing"} onClick={refresh}>
          <T>New messages · Refresh</T>
        </InlineButton>
      )}
      {older && (
        <p className="text-base text-foreground/80">
          <T>Earlier unread message</T>
        </p>
      )}
      {!posts.length && (
        <p className="text-base text-foreground/80">
          <T>No new discussion in this window.</T>
        </p>
      )}
      {decisions?.map((item) => (
        <p key={item.id} className="wrap-anywhere">
          <strong className="text-success-foreground">
            <T>Decision</T>
          </strong>
          {": "}
          {item.title}
        </p>
      ))}
      {sections ? (
        <motion.div
          initial={reduced ? false : { opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring.slow}
          className="space-y-6"
        >
          {sections.map(({ text, sources, images }, i) => (
            <Paragraph key={text} host={host} images={images}>
              <Sources
                host={host}
                posts={sources}
                paragraph={{ text, number: i + 1 }}
                label={
                  gt`Sources (${{ count: sources.length }})` +
                  " · " +
                  [
                    ...new Set(sources.map((m) => (m.author.threadId ? m.author.title : gt`You`))),
                  ].join(", ")
                }
              />
            </Paragraph>
          ))}
        </motion.div>
      ) : (
        lead && (
          <Paragraph host={host} images={visual ? [visual] : []}>
            {!lead.imageOnly && (
              <div dir="auto" className="wrap-anywhere">
                <strong>{lead.author.threadId ? lead.author.title : gt`You`}</strong>
                <ChatMarkdown
                  text={lead.text}
                  cwd={undefined}
                  environmentId={host}
                  parseRawHtml={false}
                  className="text-lg leading-relaxed @2xl:text-xl"
                />
              </div>
            )}
          </Paragraph>
        )
      )}
      {!updated && eligible && automatic && !sections && !snapshot.briefingSupported && (
        <p className="text-base text-foreground/80">
          <T>Generation unavailable for this group. Showing original messages.</T>
        </p>
      )}
      {phase === "failed" && !updated && (
        <p role="status" className="text-sm">
          <T>Couldn’t generate a sourced recap. Showing original messages.</T>
        </p>
      )}
      {phase === "writing" && (
        <p role="status" className="text-sm">
          <T>Writing recap…</T>
        </p>
      )}
      {!updated && !sections && eligible && snapshot.briefingSupported && phase !== "writing" && (
        <InlineButton onClick={() => void generate(snapshot)}>
          <T>Generate recap · uses model credits</T>
        </InlineButton>
      )}
      {!sections && posts.length > 0 && (
        <div>
          <Sources
            host={host}
            posts={posts}
            label={gt`Read recent messages (${{ count: posts.length }})`}
          />
        </div>
      )}
      {(snapshot.briefingPartial ||
        (snapshot.more && (snapshot.messages[0]?.at ?? 0) >= since)) && (
        <p className="text-base text-foreground/80">
          <T>This recap covers only part of the period. Open the group for earlier messages.</T>
        </p>
      )}
    </div>
  );
}
