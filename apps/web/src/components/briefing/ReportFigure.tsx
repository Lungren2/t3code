import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type GroupChatMessage } from "@t3tools/contracts/groupChat";
import { useGT } from "gt-react";
import { ZoomInIcon } from "lucide-react";
import { useState } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { useGroupName } from "../groupChat/GroupProfile";
import { AttachmentImage } from "../media/AttachmentImage";

type ReportFigureProps = {
  host: EnvironmentId;
  message: GroupChatMessage;
};

export function ReportFigure({ host, message }: ReportFigureProps) {
  if (!message.attachments?.length) return null;
  return <SourceFigure key={JSON.stringify([host, message.id])} host={host} message={message} />;
}

function SourceFigure({ host, message }: ReportFigureProps) {
  const gt = useGT();
  const localName = useGroupName();
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const [failed, setFailed] = useState<readonly string[]>([]);
  const attachments = message.attachments ?? [];
  const urls = useAssetUrls(
    host,
    attachments.map(({ id }) => ({ _tag: "attachment", attachmentId: id })),
  );
  const images = attachments.flatMap((image, index) => {
    const previewUrl = urls[index];
    return previewUrl && !failed.includes(previewUrl) ? [{ ...image, previewUrl }] : [];
  });
  const lead = images[0];
  const image = lead ?? attachments[0];
  if (!image) return null;

  const author = message.forwarded?.author ?? message.author;
  const designation = /(?:^|[^\p{L}\p{N}])prototypes?(?![\p{L}\p{N}])/iu.test(image.name)
    ? gt`Prototype`
    : /(?:^|[^\p{L}\p{N}])mock(?:[-_ ]?up)?s?(?![\p{L}\p{N}])/iu.test(image.name)
      ? gt`Mockup`
      : null;
  return (
    <figure className="relative mx-auto w-fit min-w-0 max-w-full">
      {lead && (
        <AttachmentImage
          key={lead.id}
          src={lead.previewUrl}
          name={lead.name}
          alt={lead.name}
          mimeType={lead.mimeType}
          loading="lazy"
          decoding="async"
          onError={() => setFailed((previous) => [...previous, lead.previewUrl])}
          className="block max-h-[65dvh] max-w-full rounded-lg object-contain"
        />
      )}
      <figcaption className="mt-2 flex items-start gap-2 text-base leading-relaxed text-foreground/75">
        <span className="min-w-0 wrap-anywhere">
          <bdi className="font-medium text-foreground">
            {author.threadId ? author.title : localName}
          </bdi>
          {" · "}
          <bdi>{designation ?? image.name}</bdi>
          {!lead && failed.length > 0 && <> · {gt`Image unavailable`}</>}
        </span>
        {lead && (
          <button
            type="button"
            aria-label={gt`Preview ${{ label: lead.name }}`}
            aria-haspopup="dialog"
            className="ms-auto flex shrink-0 cursor-zoom-in items-center gap-1 after:absolute after:inset-0 after:rounded-lg hover:text-foreground focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
            onClick={() => setPreview(buildExpandedImagePreview(images, lead.id))}
          >
            {images.length > 1 && `+${images.length - 1}`}
            <ZoomInIcon className="size-3.5" aria-hidden />
          </button>
        )}
      </figcaption>
      {preview && <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />}
    </figure>
  );
}
