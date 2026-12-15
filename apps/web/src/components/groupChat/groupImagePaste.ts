import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import { msg } from "gt-react";
import type { ClipboardEvent } from "react";
import { m } from "../../i18n/messages";
import { MAX_COMPRESSIBLE_SOURCE_BYTES } from "../../lib/imageCompression";
import { randomUUID } from "../../lib/utils";
import {
  classifyComposerAttachmentFile,
  clipboardHtmlImageContent,
  clipboardImageNotReady,
  imagesToAttachBesidePastedText,
  normalizeComposerImageFileMimeType,
  shouldHandleComposerAttachmentPaste,
} from "../chat/composerAttachmentFiles";
import type { PreparingComposerImage } from "../chat/preparingComposerImages";
import { splitTransferredFiles } from "../chat/workspaceFileDrop";

export function groupImagePaste(event: ClipboardEvent<HTMLElement>, reserved: number) {
  const data = event.clipboardData;
  const transfer = splitTransferredFiles(data);
  if (clipboardImageNotReady({ ...transfer, types: data.types })) {
    event.preventDefault();
    event.stopPropagation();
    return {
      pending: [],
      error: m(msg("The pasted image has not finished copying. Paste again in a moment.")),
    };
  }
  const files = transfer.files.filter(
    (file) => file.type.startsWith("image/") || classifyComposerAttachmentFile(file) === "image",
  );
  if (!files.length) return null;
  const plainText = data.getData("text/plain");
  const html = clipboardHtmlImageContent(data.getData("text/html"));
  const onlyImages = shouldHandleComposerAttachmentPaste({
    files,
    plainText,
    htmlIsOnlyImage: html === "only-image",
  });
  if (onlyImages) {
    event.preventDefault();
    event.stopPropagation();
  }
  const images = onlyImages
    ? files
    : imagesToAttachBesidePastedText({
        files,
        plainText,
        htmlHasImageAndText: html === "image-and-text",
      });
  const pending: PreparingComposerImage[] = [];
  let error: string | null = null;
  for (const file of images) {
    if (reserved + pending.length >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      error = m(
        msg`You can attach up to ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.`,
      );
      break;
    }
    if (classifyComposerAttachmentFile(file) !== "image") {
      error = m(
        msg`'${{ name: file.name }}' is not a supported image type. Attach GIF, HEIC, HEIF, JPEG, PNG, or WebP images.`,
      );
      continue;
    }
    if (file.size > MAX_COMPRESSIBLE_SOURCE_BYTES) {
      error = m(msg`'${{ name: file.name }}' is too large to attach, even after compression.`);
      continue;
    }
    pending.push({
      id: randomUUID(),
      name: file.name || "image",
      file: normalizeComposerImageFileMimeType(file),
      hidden: false,
    });
  }
  return { pending, error };
}
