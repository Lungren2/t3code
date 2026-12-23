import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import { BriefingPreferences, useBriefingPreferences } from "./BriefingPreferences";
import { SlidersHorizontalIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { spring } from "../../lib/springs";

import { useState } from "react";
import { isElectron } from "../../env";

import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useUiStateStore } from "../../uiStateStore";
import { useServerConfigs } from "../../state/entities";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { briefing, threadKey, type Story } from "./briefingModel";
import { GroupCatchUp, useGroupRecaps } from "./GroupCatchUp";
import { StoryLink, projectKey } from "./StoryLink";
import { useReturnTime } from "./ReturnSession";
function Section({
  title,
  rows,
  labels,
  limit = 5,
  inGroup = false,
}: {
  title: string;
  rows: Story[];
  labels: Map<string, string>;
  limit?: number;
  inGroup?: boolean;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  return (
    <section className="min-w-0">
      <h2 className="mb-3 text-xl font-semibold tracking-tight @2xl:text-2xl">{title}</h2>
      <div className="space-y-4">
        {(all ? rows : rows.slice(0, limit)).map((row) => (
          <StoryLink
            key={threadKey(row.thread)}
            story={row}
            inGroup={inGroup}
            project={labels.get(projectKey(row.thread)) ?? gt`Project`}
          />
        ))}
        {rows.length > limit && (
          <div className="p-1">
            <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? gt`Show less` : gt`Show all (${{ count: rows.length }})`}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

export function Briefing({
  threads,
  projects,
}: {
  threads: readonly EnvironmentThreadShell[];
  projects: readonly EnvironmentProject[];
}) {
  const gt = useGT();
  const hosts = useServerConfigs();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const since = useReturnTime();
  const [now] = useState(() => new Date());
  // Never carry instructions or opt-in across a different set of hosts.
  const scope = JSON.stringify([...hosts.keys()].sort());
  const [settings, save] = useBriefingPreferences(scope);
  const [editing, setEditing] = useState(false);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const [initial] = useState(() => Date.now() - 86_400_000);
  const cutoff = since ?? initial;
  const options = {
    today,
    yesterday,
    since: settings.includeYesterday ? Math.min(yesterday, cutoff) : cutoff,
    preferences: settings.instructions,
    automatic: settings.generateOnOpen,
  };
  const reduced = useReducedMotion();
  const labels = new Map(
    projects.map((p) => [
      scopedProjectKey(scopeProjectRef(p.environmentId, p.id)),
      [p.title, hosts.size > 1 ? hosts.get(p.environmentId)?.environment.label : null]
        .filter(Boolean)
        .join(" · "),
    ]),
  );
  const visible = threads.filter((t) => labels.has(projectKey(t)));
  const { attention, finished, running, resume } = briefing(
    visible,
    visits,
    cutoff,
    now.toISOString(),
  );
  const recaps = useGroupRecaps(visible, [...attention, ...finished, ...running], options.since);

  const shown = new Set(
    [...attention, ...finished, ...running].map((row) => threadKey(row.thread)),
  );
  const covered = new Set(
    recaps.flatMap((group) => group.rows.map((story) => threadKey(story.thread))),
  );
  const earlier = resume.filter((row) => !shown.has(threadKey(row.thread))).slice(0, 1);
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Briefing`)}
      className="h-dvh min-h-0 overflow-hidden"
    >
      <WorkspacePageHeader data-chat-header electron={isElectron}>
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          <T>Briefing</T>
        </h1>
        <Button
          variant="ghost"
          size="sm"
          className="[-webkit-app-region:no-drag]"
          aria-label={gt`Customize briefing`}
          title={gt`Customize briefing`}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          <SlidersHorizontalIcon />
          <span className="hidden sm:inline">
            <T>Customize briefing</T>
          </span>
        </Button>
      </WorkspacePageHeader>
      <div
        data-workspace-area="conversation"
        className="@container relative mx-1 min-h-0 flex-1 overflow-hidden rounded-t-3xl"
      >
        <div className="absolute inset-0 overflow-y-auto overscroll-contain scrollbar-gutter-both bg-linear-to-b from-background/50 to-background/65 backdrop-blur-xs">
          <motion.article
            initial={reduced ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={spring.slow}
            className="min-h-full px-5 py-8 @2xl:px-9 @4xl:py-10 @6xl:px-12 @7xl:px-14"
          >
            <div className="mx-auto max-w-3xl text-lg leading-relaxed @2xl:text-xl @2xl:leading-relaxed @4xl:max-w-screen-2xl @4xl:text-lg @4xl:leading-relaxed @5xl:text-xl @5xl:leading-relaxed @min-[96rem]:text-2xl @min-[96rem]:leading-relaxed">
              {editing && (
                <BriefingPreferences
                  key={scope}
                  initial={settings}
                  onSave={save}
                  onClose={() => setEditing(false)}
                  hosts={[...hosts.values()].map((host) => host.environment.label).join(", ")}
                />
              )}
              <div className="space-y-12">
                <Section title={gt`Needs your attention`} rows={attention} labels={labels} />
                {recaps.map((recap, index) => (
                  <GroupCatchUp key={recap.key} recap={recap} options={options} index={index}>
                    <Section
                      inGroup
                      title={gt`Recent results`}
                      rows={recap.rows.filter((r) => r.kind === "completed")}
                      labels={labels}
                    />
                    <Section
                      inGroup
                      title={gt`In progress`}
                      rows={recap.rows.filter((r) => r.kind === "working" || r.kind === "waiting")}
                      labels={labels}
                      limit={3}
                    />
                  </GroupCatchUp>
                ))}
                <Section
                  title={gt`Recent results`}
                  rows={finished.filter((r) => !covered.has(threadKey(r.thread)))}
                  labels={labels}
                />
                <Section
                  title={gt`In progress`}
                  rows={running.filter((r) => !covered.has(threadKey(r.thread)))}
                  labels={labels}
                  limit={3}
                />
                {!recaps.length && !finished.length && !running.length && !attention.length && (
                  <p>
                    <T>No new results in this window.</T>
                  </p>
                )}
                <Section
                  title={gt`Pick up where you left off`}
                  rows={earlier}
                  labels={labels}
                  limit={3}
                />
              </div>
            </div>
          </motion.article>
        </div>
      </div>
    </SidebarInset>
  );
}
