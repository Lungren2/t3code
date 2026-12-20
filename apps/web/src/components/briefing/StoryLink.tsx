import {
  scopeProjectRef,
  scopedProjectKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { useThreadHasUnsentDraft } from "../../composerDraftStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { type Story } from "./briefingModel";
import { useThreadExcerpt } from "./ThreadExcerpt";

const timestamp = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
export const projectKey = (t: EnvironmentThreadShell) =>
  scopedProjectKey(scopeProjectRef(t.environmentId, t.projectId));

export function StoryLink({
  story,
  project,
  inGroup = false,
}: {
  story: Story;
  project: string;
  inGroup?: boolean;
}) {
  const gt = useGT();
  const { thread, kind, at } = story;
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const draft = useThreadHasUnsentDraft(ref);
  const label = {
    approval: gt`Approval needed`,
    input: thread.source.pendingRuntimeRequest?.userOnly
      ? gt`Open private request`
      : gt`Answer in thread`,
    action: gt`Action needed`,
    request: gt`Review guest request`,
    failed: gt`Run failed`,
    limited: gt`Usage limit`,
    working: gt`Working`,
    waiting: gt`Waiting`,
    completed: gt`Run finished`,
    resume: draft ? gt`Unsent draft` : gt`Last opened`,
  }[kind];
  const name = thread.group && thread.dmName;
  const excerpt = useThreadExcerpt(thread);
  const detail =
    kind === "resume" ? (name ? thread.dmBio || thread.title : null) : excerpt || label;
  const context = inGroup ? null : (thread.group?.name ?? project);
  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(ref)}
      aria-description={[context, label, at > 0 ? timestamp.format(at) : null]
        .filter(Boolean)
        .join(" · ")}
      className="group block min-w-0 wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring"
    >
      <bdi className="font-medium underline decoration-foreground/40 underline-offset-4 group-hover:decoration-current">
        {name || thread.title}
      </bdi>
      {detail && (
        <>
          {": "}
          <bdi className="whitespace-pre-line">{detail}</bdi>
        </>
      )}
      {draft && (
        <span className="ms-2 text-info-foreground">
          <T>Unsent draft</T>
        </span>
      )}
    </Link>
  );
}
