import { ChatFileAttachment, type ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { GroupChatError, GroupVoiceNote } from "@t3tools/contracts/groupChat";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";

const invalid = () =>
  new GroupChatError({
    message: "Attach a valid 16 kHz mono WAV voice recording of up to five minutes.",
  });
const isFile = Schema.is(ChatFileAttachment);
const isNote = Schema.is(GroupVoiceNote);

export function validRecording(note: GroupVoiceNote) {
  if (!isNote(note)) return false;
  const { name, source, sizeBytes } = note.attachment;
  const bytes = sizeBytes - 44;
  return (
    !source &&
    /^[^\\/:\p{Cc}]+\.wav$/iu.test(name) &&
    bytes % 2 === 0 &&
    Math.abs(bytes / 32 - note.durationMs) <= 1
  );
}

// Validate the claimed copy, not the mutable pending upload. Match the recorder's
// canonical PCM layout exactly without loading minutes of audio into memory.
export const claimedRecording = Effect.fn("GroupChat.claimedRecording")(
  function* (note: GroupVoiceNote, attachment: ChatAttachment | undefined) {
    if (!isFile(attachment)) return yield* invalid();
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    const path = resolveAttachmentPath({ attachmentsDir, attachment });
    if (!path) return yield* invalid();
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.open(path);
    const header = Option.getOrUndefined(yield* file.readAlloc(44));
    const expected = encodeSpeechWav(new Float32Array(0));
    const view = new DataView(expected.buffer);
    view.setUint32(4, attachment.sizeBytes - 8, true);
    view.setUint32(40, attachment.sizeBytes - 44, true);
    if (
      Number((yield* file.stat).size) !== attachment.sizeBytes ||
      !header ||
      !expected.every((byte, index) => header[index] === byte)
    )
      return yield* invalid();
    return { ...note, attachment };
  },
  Effect.scoped,
  Effect.mapError(invalid),
);
