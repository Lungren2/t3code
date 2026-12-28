import { type OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import {
  type ThreadTitleMode,
  ThreadTitlePolicyChange,
  threadTitlePolicyOf,
} from "@t3tools/contracts/threadTitle";
import * as Schema from "effect/Schema";

type Thread = Pick<
  OrchestrationV2AppThread,
  "title" | "titlePolicy" | "titleRenamed" | "titleRegeneration"
>;
const validChange = Schema.is(ThreadTitlePolicyChange);

export function replaceThreadTitle(thread: Thread, title: string, mode: ThreadTitleMode) {
  const policy = threadTitlePolicyOf(thread);
  return {
    title,
    titleRenamed: mode === "fixed",
    titlePolicy: {
      mode,
      revision: policy.revision + 1,
      activity: policy.activity,
    },
  };
}

export function changeThreadTitlePolicy(thread: Thread, change: ThreadTitlePolicyChange) {
  const policy = threadTitlePolicyOf(thread);
  if (!validChange(change)) return "Invalid thread title or activity.";
  if (change.expectedRevision !== policy.revision)
    return "Thread naming changed. Review the latest title and try again.";
  const revision = policy.revision + 1;
  switch (change.action) {
    case "clearActivity":
      return policy.activity === undefined
        ? null
        : { titlePolicy: { ...policy, activity: undefined, revision } };
    case "mode":
      if (change.mode === policy.mode) return null;
      return { ...replaceThreadTitle(thread, thread.title, change.mode), titleRegeneration: null };
    case "undo":
      if (!policy.undoTitle) return "There is no title change to undo.";
      return { ...replaceThreadTitle(thread, policy.undoTitle, "fixed"), titleRegeneration: null };
    case "decline":
    case "accept":
      if (policy.mode !== "suggested" || !policy.suggestion)
        return "There is no pending title suggestion.";
      return {
        ...(change.action === "accept" ? { title: policy.suggestion } : {}),
        titlePolicy: {
          mode: policy.mode,
          revision,
          activity: policy.activity,
          undoTitle: change.action === "accept" ? thread.title : policy.undoTitle,
        },
        titleRegeneration: null,
      };
    case "report": {
      if (change.title === undefined && change.activity === undefined)
        return "Report a title or activity.";
      const activity = change.activity === undefined ? policy.activity : change.activity?.trim();
      const title = change.title?.trim();
      if (title !== undefined && title !== thread.title) {
        if (policy.mode === "fixed") return "This thread's title is fixed.";
        if (thread.titleRegeneration) return "Title generation is in progress.";
        if (policy.mode === "automatic") {
          return { title, titlePolicy: { ...policy, activity, revision, undoTitle: thread.title } };
        }
        if (title !== policy.suggestion) {
          return { titlePolicy: { ...policy, activity, revision, suggestion: title } };
        }
      }
      if (activity === policy.activity) return null;
      return { titlePolicy: { ...policy, activity, revision } };
    }
  }
}
