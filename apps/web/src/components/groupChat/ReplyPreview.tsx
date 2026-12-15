import type { GroupChatMessage, ThreadId } from "@t3tools/contracts";
import { cn } from "../../lib/utils";
import { useGroupName } from "./GroupProfile";
import { senderTone } from "./GroupAvatar";

export function ReplyPreview({
  message,
  names,
}: {
  message: Pick<GroupChatMessage, "author" | "text">;
  names: ReadonlyMap<ThreadId, string>;
}) {
  const name = useGroupName();
  const { threadId, title } = message.author;
  return (
    <span
      className={cn(
        "block w-full min-w-0 overflow-hidden rounded-xl px-3 py-2 text-start text-xs/4 text-group-ink",
        threadId ? "bg-group-quote-agent" : "bg-group-quote-user",
      )}
    >
      <strong className={cn("block truncate font-semibold", senderTone(threadId))} dir="auto">
        {threadId ? (names.get(threadId) ?? title) : name}
      </strong>
      <span dir="auto" className="mt-0.5 line-clamp-2 wrap-anywhere">
        {message.text}
      </span>
    </span>
  );
}
