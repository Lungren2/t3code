import { useEffect, useState, type ReactNode } from "react";
import { T, useGT } from "gt-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type CoveRoom, type CovePost } from "@t3tools/contracts/cove";
import { useNavigate } from "@tanstack/react-router";
import { useProjects } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import { newDraftId, newThreadId } from "../../lib/utils";
import { useComposerDraftStore } from "../../composerDraftStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useCove, linkCove, threadScope } from "../../connection/coveWorkspace";
import type { CoveDevice } from "../../connection/coveClient";
import { CoveTimeline } from "../CoveTimeline";
import { ThreadRouteView } from "../ThreadRouteView";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { coveRepo, canShareThread } from "./coveTranscript";
import { useCoveScopes } from "./coveSharing";
import { CoveComposerContext } from "../chat/coveComposerContext";

export function CoveContinue({
  device,
  room,
  index,
  posts,
  pass,
}: {
  device: CoveDevice;
  room: CoveRoom;
  index: number;
  posts: readonly CovePost[];
  pass: ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const subject = room.subjects[index]!;
  const projects = useProjects().filter(
    (p) =>
      readEnvironmentScope(p.environmentId, AuthOrchestrationOperateScope) &&
      coveRepo(p) === subject.repo.toLowerCase(),
  );
  const links = useCove((s) => s.links);
  const linked = useCoveScopes().find(
    (c) =>
      !c.group &&
      c.subjects[0]?.repo === subject.repo.toLowerCase() &&
      links[c.key]?.roomId === room.id &&
      links[c.key]?.index === index,
  )?.threads[0];
  const [choice, setChoice] = useState("");
  const project =
    projects.find((p) => JSON.stringify([p.environmentId, p.id]) === choice) ||
    (projects.length === 1 ? projects[0] : undefined);
  const key = project
    ? JSON.stringify(["cove", device.deviceId, room.id, index, project.environmentId, project.id])
    : null;
  const draftId = useComposerDraftStore((s) =>
    key ? s.getDraftSessionByLogicalProjectKey(key)?.draftId : undefined,
  );
  const draft = useComposerDraftStore((s) => (draftId ? s.getDraftSession(draftId) : null));
  const env = project?.environmentId;
  const id = project?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reserve a separate local draft; opening a share never mutates a project's ordinary draft.
  useEffect(() => {
    if (!key || !env || !id || linked || draft) return;
    const store = useComposerDraftStore.getState();
    if (store.getDraftSessionByLogicalProjectKey(key)) return;
    const reserved = newDraftId();
    store.setLogicalProjectDraftThreadId(key, scopeProjectRef(env, id), reserved, {
      threadId: newThreadId(),
      envMode: "local",
      environmentSelection: "manual",
    });
    store.applyStickyState(reserved);
  }, [key, env, id, linked, draft]);
  const [include, setInclude] = useState(true);
  const [approvedNote, setApprovedNote] = useState<string | null>(null);
  const timeline = <CoveTimeline posts={posts} index={index} roomId={room.id} />;
  const target = linked
    ? { kind: "server" as const, threadRef: scopeThreadRef(linked.environmentId, linked.id) }
    : draft && draftId
      ? { kind: "draft" as const, draftId }
      : null;
  if (!target || (linked && !canShareThread(linked)))
    return (
      <>
        {timeline}
        <div className="chat-content-lane mx-auto flex items-center justify-between gap-2 pb-5 text-sm">
          {linked ? (
            <T>Wait for the thread to stop before sharing.</T>
          ) : projects.length > 1 ? (
            <Select value={choice} onValueChange={(v) => setChoice(v ?? "")}>
              <SelectTrigger aria-label={gt`Continue in`}>
                <SelectValue>{() => gt`Continue in`}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projects.map((p) => {
                  const value = JSON.stringify([p.environmentId, p.id]);
                  return (
                    <SelectItem value={value} key={value}>
                      {p.workspaceRoot}
                    </SelectItem>
                  );
                })}
              </SelectPopup>
            </Select>
          ) : projects.length === 0 ? (
            <T>Open a matching GitHub project to continue.</T>
          ) : (
            <T>Loading…</T>
          )}
          {pass}
        </div>
      </>
    );
  const destination = linked
    ? scopeThreadRef(linked.environmentId, linked.id)
    : scopeThreadRef(draft!.environmentId, draft!.threadId);
  const received = linked
    ? posts.filter(
        (p) =>
          p.author !== device.login &&
          p.revision > (posts.findLast((p) => p.author === device.login)?.revision ?? 0),
      )
    : posts;
  const incoming = received.some((p) => p.messages?.some((m) => m.subject === index));
  // A note belongs to the room, not to every project's model. Consent is per destination and handoff.
  const latest = received.at(-1);
  const note =
    latest &&
    latest.author !== device.login &&
    latest.text.trim() &&
    (!latest.messages?.length || latest.messages.some((m) => m.subject === index))
      ? latest
      : undefined;
  const noteKey = JSON.stringify([room.id, room.revision, index, destination]);
  return (
    <CoveComposerContext
      value={{
        room,
        index,
        posts,
        device,
        destination,
        projectId: linked?.projectId ?? draft!.projectId,
        include: include && incoming,
        note,
        includeNote: !!note && approvedNote === noteKey,
        setIncludeNote: (next) => setApprovedNote(next ? noteKey : null),
        received,
        pass,
        setInclude,
        incoming,
        onStarted: (ref) => {
          linkCove(device, room, [{ scope: threadScope(ref), index }]);
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(ref),
            replace: true,
          });
        },
      }}
    >
      <ThreadRouteView inline target={target} />
    </CoveComposerContext>
  );
}
