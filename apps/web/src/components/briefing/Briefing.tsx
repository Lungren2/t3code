import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import { BriefingPreferences, useBriefingPreferences } from "./BriefingPreferences";
import { SlidersHorizontalIcon, PlusIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { spring } from "../../lib/springs";

import { useState } from "react";
import { isElectron } from "../../env";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useNowMinute } from "../../hooks/useNowMinute";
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
}: {
  title: string;
  rows: Story[];
  labels: Map<string, string>;
  limit?: number;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  return (
    <section className="min-w-0">
      <h2 className="mb-4 text-xl font-semibold tracking-tight @2xl:text-2xl">{title}</h2>
      <div className="space-y-4">
        {(all ? rows : rows.slice(0, limit)).map((row) => (
          <StoryLink
            key={threadKey(row.thread)}
            story={row}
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
  startProject,
}: {
  threads: readonly EnvironmentThreadShell[];
  projects: readonly EnvironmentProject[];
  startProject: EnvironmentProject;
}) {
  const gt = useGT();
  const open = useNewThreadHandler();
  const hosts = useServerConfigs();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const since = useReturnTime();
  const minute = useNowMinute();
  const now = new Date(minute + ":00.000Z");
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
    automatic: settings.automatic,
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
  const target = startProject;
  const { attention, finished, running, resume } = briefing(
    visible,
    visits,
    cutoff,
    now.toISOString(),
  );
  const recaps = useGroupRecaps(visible, [...attention, ...finished, ...running], options.since);
  const grouped = new Set(recaps.flatMap((r) => r.rows.map((row) => row.thread)));
  const rest = (rows: Story[]) => rows.filter((r) => !grouped.has(r.thread));
  const shown = new Set(
    [...attention, ...finished, ...running].map((row) => threadKey(row.thread)),
  );
  const earlier = resume.filter((row) => !shown.has(threadKey(row.thread)));
  const hour = now.getHours();
  const morning = hour < 12;
  const night = hour >= 18;

  const [error, setError] = useState(false);
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Briefing`)}
      className="h-dvh min-h-0 overflow-hidden"
    >
      <WorkspacePageHeader data-chat-header electron={isElectron}>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          <T>Briefing</T>
        </span>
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
        <Button
          variant="outline"
          size="sm"
          className="[-webkit-app-region:no-drag]"
          onClick={() => {
            setError(false);
            void open(scopeProjectRef(target.environmentId, target.id)).catch(() => setError(true));
          }}
        >
          <PlusIcon />
          <T>New thread</T>
        </Button>
      </WorkspacePageHeader>
      <div
        data-workspace-area="conversation"
        className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both"
      >
        <motion.article
          initial={reduced ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring.slow}
          className="min-h-full bg-linear-to-b from-background/45 via-background/25 to-transparent px-5 py-8 @2xl:px-10 @2xl:py-12"
        >
          <div className="mx-auto max-w-3xl text-lg leading-relaxed @2xl:text-xl @2xl:leading-relaxed">
            <h1 className="mb-9 text-3xl font-semibold tracking-tight @2xl:text-4xl">
              {morning ? gt`Good morning` : night ? gt`Good evening` : gt`Good afternoon`}
            </h1>
            {editing && (
              <BriefingPreferences
                key={scope}
                initial={settings}
                onSave={save}
                onClose={() => setEditing(false)}
                hosts={[...hosts.values()].map((host) => host.environment.label).join(", ")}
              />
            )}
            {error && (
              <p role="alert">
                <T>Couldn’t start a new thread</T>
              </p>
            )}
            <div className="space-y-10">
              <Section title={gt`Needs your attention`} rows={attention} labels={labels} />
              {recaps.map((recap, index) => (
                <GroupCatchUp
                  key={recap.key}
                  recap={recap}
                  labels={labels}
                  options={options}
                  index={index}
                />
              ))}
              <Section title={gt`Recent results`} rows={rest(finished)} labels={labels} />
              <Section title={gt`In progress`} rows={rest(running)} labels={labels} limit={3} />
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
    </SidebarInset>
  );
}
