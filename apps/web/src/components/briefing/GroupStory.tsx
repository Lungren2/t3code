import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type GroupChatResult,
  type GroupChatMessage,
  type GroupBriefing,
} from "@t3tools/contracts/groupChat";
import { T, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState, useEffect, useEffectEvent } from "react";
import { GroupAvatar } from "../groupChat/GroupAvatar";
import { useChatCommand } from "../groupChat/useGroupChat";
import { InlineButton } from "../ui/button";
import ChatMarkdown from "../ChatMarkdown";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { spring } from "../../lib/springs";

import type { ReportOptions } from "./BriefingPreferences";
import { ReportFigure } from "./ReportFigure";

const clock = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
type Message = GroupChatMessage;
type ChapterPart = GroupBriefing["sections"][number];
function Diagram({ diagram }: { diagram: NonNullable<ChapterPart["diagram"]> }) {
  const reduced = useReducedMotion();
  return (
    <figure className="@container/diagram space-y-5 border-y border-foreground/20 py-5">
      <figcaption className="font-sans text-lg font-medium leading-snug text-balance wrap-anywhere">
        {diagram.caption}
      </figcaption>
      <ol className="flex flex-col gap-3 @sm/diagram:flex-row">
        {diagram.steps.map((step, i) => (
          <motion.li
            key={step}
            className="relative flex min-w-0 flex-1 items-start gap-3 text-base leading-snug wrap-anywhere @sm/diagram:flex-col @sm/diagram:items-center @sm/diagram:text-center @sm/diagram:text-balance"
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...spring.slow, delay: i * 0.055 }}
          >
            {i + 1 < diagram.steps.length && (
              <span
                aria-hidden
                className="absolute start-4 top-8 -bottom-3 w-px bg-foreground/30 @sm/diagram:start-[calc(50%+1rem)] @sm/diagram:top-4 @sm/diagram:h-px @sm/diagram:w-[calc(100%-1.25rem)]"
              />
            )}
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-full border border-info-foreground/40 bg-info-foreground/10 font-serif text-lg tabular-nums"
            >
              {i + 1}
            </span>
            <bdi>{step}</bdi>
          </motion.li>
        ))}
      </ol>
    </figure>
  );
}
function Sources({
  host,
  posts,
  label,
  paragraph,
}: {
  host: EnvironmentId;
  posts: readonly Message[];
  label: string;
  paragraph: ChapterPart;
}) {
  const reduced = useReducedMotion();
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const contributors = new Map(
    posts.flatMap(({ author }) =>
      author.threadId ? [[author.threadId, author.title] as const] : [],
    ),
  );
  const toggle = (
    <button
      type="button"
      onClick={() => setExpanded(!expanded)}
      aria-expanded={expanded}
      aria-label={[label, ...contributors.values()].join(" · ")}
      className="mt-3 flex w-fit max-w-full cursor-pointer items-center gap-2 font-sans text-sm text-foreground/75 hover:text-foreground hover:underline aria-expanded:text-foreground"
    >
      <span className="flex -space-x-1">
        {Array.from(contributors.keys(), (id) => (
          <GroupAvatar key={id} id={id} badge />
        ))}
      </span>
      <bdi className="min-w-0 truncate">
        {contributors.size ? Array.from(contributors.values()).join(", ") : label}
      </bdi>
      <ChevronDownIcon aria-hidden className={expanded ? "size-4 rotate-180" : "size-4"} />
    </button>
  );
  return (
    <>
      <div>
        <p
          dir="auto"
          className="font-serif font-normal leading-relaxed wrap-anywhere [orphans:3] [widows:3] [hyphenate-limit-chars:8_4_4] @sm:text-justify @sm:hyphens-auto"
        >
          {paragraph.text}
        </p>
        <div className="break-before-avoid">{toggle}</div>
      </div>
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
              {paragraph.commits?.map((commit) => (
                <p key={commit.project + commit.hash} className="text-base wrap-anywhere">
                  <bdi>{commit.project}</bdi> <code>{commit.hash}</code> {commit.subject}
                </p>
              ))}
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
    if (
      (!sources.length && !section.commits?.length) ||
      sources.length !== section.sourceIds.length
    )
      return;
    const image = sources.find(
      (post) =>
        post.id === section.figureId && post.attachments?.length && !illustrated.has(post.id),
    );
    if (image) illustrated.add(image.id);
    sections.push({ ...section, sources, image });
  }
  return sections;
}

type Props = {
  host: EnvironmentId;
  groupId: string;
  options: ReportOptions;
  last: number;
  hasThreadWork: boolean;
};
export function GroupStory({ host, groupId, options, last, hasThreadWork }: Props) {
  const { since, preferences, today, yesterday, automatic } = options;
  const run = useChatCommand(host);
  const [snapshot, setSnapshot] = useState<GroupChatResult | null>();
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
    setSnapshot({
      ...page,
      briefing: report,
      briefingPartial: result?.briefingPartial ?? page.briefingPartial,
    });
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
          (page.messages.at(-1)?.seq ?? 0) >= last &&
          (page.briefingHasCommits ||
            page.messages.some((m) => m.at >= since && !m.mentionOnly && m.author.threadId))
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
        <T>Writing recap…</T>
      </p>
    );
  if (!snapshot)
    return (
      <InlineButton onClick={refresh}>
        <T>Retry conversation</T>
      </InlineButton>
    );
  const recent = snapshot.messages.filter((m) => m.at >= since && !m.mentionOnly);
  const updated = last > (snapshot.messages.at(-1)?.seq ?? 0);
  const sections = updated
    ? undefined
    : resolveSections(snapshot.briefing, recent, snapshot.messages.at(-1)?.seq ?? 0);
  const eligible = snapshot.briefingHasCommits || recent.some((m) => m.author.threadId);
  if (updated)
    return (
      <InlineButton disabled={phase === "writing"} onClick={refresh}>
        <T>New messages · Refresh</T>
      </InlineButton>
    );
  if (!eligible && !sections && snapshot.briefingSupported)
    return hasThreadWork ? null : (
      <p>
        <T>No new results in this window.</T>
      </p>
    );
  if (phase === "writing")
    return (
      <p role="status">
        <T>Writing recap…</T>
      </p>
    );
  if (!sections)
    return (
      <div className="space-y-3">
        {(!snapshot.briefingSupported || phase === "failed") && (
          <p role="status">
            <T>A reliable chapter isn’t available for this group.</T>
          </p>
        )}
        {snapshot.briefingSupported && (
          <InlineButton onClick={() => void generate(snapshot)}>
            <T>Generate recap · uses model credits</T>
          </InlineButton>
        )}
      </div>
    );
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring.slow}
      className="space-y-6"
    >
      <Chapter host={host} sections={sections} />
      {(snapshot.briefingPartial ||
        (snapshot.more && (snapshot.messages[0]?.at ?? 0) >= since)) && (
        <p className="text-base text-foreground/80">
          <T>This recap covers only part of the period. Open the group for earlier messages.</T>
        </p>
      )}
    </motion.div>
  );
}

function Chapter({
  host,
  sections,
}: {
  host: EnvironmentId;
  sections: NonNullable<ReturnType<typeof resolveSections>>;
}) {
  const gt = useGT();
  return (
    <div className="min-w-0 space-y-6 @4xl:columns-2 @4xl:gap-14 @4xl:[column-rule:1px_solid_var(--border)] @6xl:gap-20">
      {sections.map((part) => (
        <div key={part.text} className="space-y-6">
          <Sources
            host={host}
            posts={part.sources}
            paragraph={part}
            label={gt`Sources (${{ count: part.sources.length + (part.commits?.length ?? 0) }})`}
          />
          {part.diagram && (
            <div className="break-inside-avoid">
              <Diagram diagram={part.diagram} />
            </div>
          )}
          {part.image && (
            <div className="break-inside-avoid">
              <ReportFigure host={host} message={part.image} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
