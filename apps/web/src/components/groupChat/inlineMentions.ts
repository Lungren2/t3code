import type { GroupChatInlineMention, ThreadId } from "@t3tools/contracts";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import {
  formatInlineContextReference,
  inlineContextReferenceReplacement,
} from "../../lib/composerContextReferences";

export const GROUP_MENTION_KIND = "group-mention";
export type MentionTargets = ReadonlyMap<string, ThreadId | null>;

export function insertGroupMention(
  source: string,
  start: number,
  end: number,
  contextId: string,
  label: string,
) {
  const replacement = inlineContextReferenceReplacement(source, { start, end }, [
    { kind: GROUP_MENTION_KIND, contextId, label },
  ]);
  return {
    text: source.slice(0, start) + replacement.text + source.slice(replacement.end),
    cursor: start + replacement.text.length,
  };
}

// Resolve only tokens selected in this draft. The document, not the lookup table,
// determines who gets notified after editing, deleting, or undoing a mention.
export function resolveGroupMentions(
  source: string,
  targets: MentionTargets,
  names: ReadonlyMap<ThreadId, string>,
) {
  const inlineMentions: GroupChatInlineMention[] = [];
  const recipients = new Set<ThreadId>();
  let all = false;
  let text = "";
  let cursor = 0;
  for (const ref of collectComposerContextReferences(source)) {
    if (ref.kind !== GROUP_MENTION_KIND) continue;
    text += source.slice(cursor, ref.start);
    cursor = ref.end;
    const threadId = targets.get(ref.contextId);
    if (threadId === undefined) {
      text += ref.label;
      continue;
    }
    const start = text.length;
    if (threadId === null) all = true;
    else recipients.add(threadId);
    text +=
      threadId === null ? "@all" : names.has(threadId) ? `@${names.get(threadId)}` : ref.label;
    inlineMentions.push({ start, end: text.length, threadId });
  }
  text += source.slice(cursor);
  return { text, inlineMentions, recipients, all };
}

// Pass the whole message through Markdown once, even when a mention is inside emphasis.
export function groupMentionMarkdown(text: string, spans: readonly GroupChatInlineMention[]) {
  let result = "";
  let cursor = 0;
  for (const [index, { start, end }] of spans.entries()) {
    result += text.slice(cursor, start);
    result += formatInlineContextReference({
      kind: GROUP_MENTION_KIND,
      contextId: String(index),
      label: text.slice(start, end),
    });
    cursor = end;
  }
  return result + text.slice(cursor);
}
