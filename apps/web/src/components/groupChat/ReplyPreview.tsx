import { useAssetUrls } from "../../assets/assetUrls";
import { AttachmentImage } from "../media/AttachmentImage";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import { type GroupChatMessage } from "@t3tools/contracts/groupChat";
import { cn } from "../../lib/utils";
import { useGroupName } from "./GroupProfile";
import { senderTone } from "./GroupAvatar";
import { groupMessageCaption } from "./groupMessageCaption";
import { VoiceNoteLabel } from "./VoiceNote";

function QuotedImage({
  image,
  environmentId,
}: {
  image: ChatImageAttachment;
  environmentId: EnvironmentId;
}) {
  const [url] = useAssetUrls(environmentId, [{ _tag: "attachment", attachmentId: image.id }]);
  return url ? (
    <AttachmentImage
      src={url}
      name={image.name}
      mimeType={image.mimeType}
      alt={image.name}
      loading="lazy"
      className="size-14 shrink-0 self-center object-cover"
    />
  ) : null;
}

export function ReplyPreview({
  image,
  environmentId,
  message,
  names,
}: {
  message: Pick<GroupChatMessage, "author" | "text" | "voice"> &
    Pick<NonNullable<GroupChatMessage["reply"]>, "voiceDurationMs">;
  image?: ChatImageAttachment | undefined;
  environmentId?: EnvironmentId;
  names: ReadonlyMap<ThreadId, string>;
}) {
  const name = useGroupName();
  const { threadId, title } = message.author;
  const duration = message.voice?.durationMs ?? message.voiceDurationMs;
  const caption = groupMessageCaption(message);
  return (
    <span
      className={cn(
        "flex w-full min-w-0 overflow-hidden rounded-xl text-start text-xs/4 text-group-ink",
        threadId ? "bg-group-quote-agent" : "bg-group-quote-user",
      )}
    >
      <span className={cn("w-1 shrink-0 bg-current", senderTone(threadId))} />
      <span className="min-w-0 flex-1 px-2 py-1.5">
        <strong className={cn("block truncate font-semibold", senderTone(threadId))} dir="auto">
          {threadId ? (names.get(threadId) ?? title) : name}
        </strong>
        <span dir="auto" className="mt-0.5 line-clamp-2 wrap-anywhere">
          {duration && <VoiceNoteLabel durationMs={duration} />}
          {duration && caption ? " · " : null}
          {caption}
        </span>
      </span>
      {image && environmentId && <QuotedImage image={image} environmentId={environmentId} />}
    </span>
  );
}
