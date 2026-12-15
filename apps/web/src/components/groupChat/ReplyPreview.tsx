import type { GroupChatMessage, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { cn } from "../../lib/utils";
import { projectColor } from "../../projectIdentity";
import { projectIconColorClassName } from "../../projectIconColors";

export function ReplyPreview({
  message,
  names,
}: {
  message: Pick<GroupChatMessage, "author" | "text">;
  names: ReadonlyMap<ThreadId, string>;
}) {
  const gt = useGT();
  const { threadId, title } = message.author;
  return (
    <span
      className={cn(
        "block w-full min-w-0 overflow-hidden rounded-lg border-s-3 border-current bg-foreground/5 px-2.5 py-1.5 text-start text-xs/4 dark:bg-black/25",
        threadId ? projectIconColorClassName(projectColor(threadId)) : "text-info-foreground",
      )}
    >
      <strong className="block truncate font-semibold" dir="auto">
        {threadId ? (names.get(threadId) ?? title) : gt`You`}
      </strong>
      <span dir="auto" className="mt-0.5 line-clamp-2 text-foreground/75 wrap-anywhere">
        {message.text}
      </span>
    </span>
  );
}
