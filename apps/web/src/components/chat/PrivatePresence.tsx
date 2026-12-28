import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { type RunId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useServerConfigs } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { ResponseDots } from "../groupChat/ConversationPresence";
import { ASSISTANT_MESSAGE_CLASS } from "./TimelineRowParts";

type Props = { thread: ScopedThreadRef; runId: RunId };

function Narration({ thread: { environmentId, threadId }, runId }: Props) {
  const gt = useGT();
  const [summary, setSummary] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only request updates while this run is visible and cancel in-flight work on navigation
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    const interval = window.setInterval(async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const result = await runAtomCommand(
          appAtomRegistry,
          projectEnvironment.narrate,
          {
            environmentId,
            input: { threadId, runId },
          },
          { signal },
        );
        if (!signal.aborted) setSummary(result._tag === "Success" ? result.value : null);
      } finally {
        pending = false;
      }
    }, 20_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [environmentId, threadId, runId]);
  return <span dir="auto">{summary ?? gt`working`}</span>;
}

export function PrivatePresence({ thread, runId }: Props) {
  const gt = useGT();
  const allowed = useAtomValue(projectEnvironment.narrate.permissionAtom(thread.environmentId));
  const enabled = useServerConfigs().get(thread.environmentId)?.settings.liveActivitySummaries;
  return (
    <div className="chat-content-lane pb-2">
      <div role="status" className={ASSISTANT_MESSAGE_CLASS}>
        <div className="flex items-center gap-2 text-xs font-medium leading-5">
          {enabled && allowed ? <Narration thread={thread} runId={runId} /> : gt`working`}
          <ResponseDots />
        </div>
      </div>
    </div>
  );
}
