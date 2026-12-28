import { translatableError } from "@t3tools/client-runtime/errors";
import {
  transcribeCloudPcm,
  transcribeEnvironmentPcm,
  VoiceTranscriptionError,
} from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { GROUP_CHAT_MESSAGE_MAX_CHARS, type GroupVoiceNote } from "@t3tools/contracts/groupChat";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { getClientSettings } from "../../hooks/useSettings";
import { uploadStandaloneFile } from "../../lib/attachmentUploadQueue";
import { randomUUID } from "../../lib/utils";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { bindAudioGrant, readAudioChoice } from "../../speech/voiceConsent";
import { readEnvironmentScope, readPreparedConnection } from "../../state/session";

const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);
const recordingError = () =>
  translatableError(msg("Record a 16 kHz mono WAV voice note of up to five minutes."));
const consentError = () =>
  translatableError(
    msg("Choose OpenAI or local transcription in Settings → Voice before sending a voice note."),
  );

async function transcribe(file: File, grantId: string) {
  const choice = readAudioChoice();
  if (!choice || choice === "off" || choice.id !== grantId) throw consentError();
  const destination = choice.destination;
  if (
    destination.kind === "device" ||
    (destination.kind === "cloud" && destination.provider !== "openai")
  )
    throw consentError();

  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = encodeSpeechWav({ s16le: new Uint8Array(0) });
  const view = new DataView(header.buffer);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(40, bytes.length - 44, true);
  if (!header.every((byte, i) => bytes[i] === byte)) throw recordingError();

  const prepared = readPreparedConnection(destination.environmentId);
  if (
    !prepared ||
    !readEnvironmentScope(destination.environmentId, AuthOrchestrationOperateScope)
  ) {
    throw translatableError(
      msg("Voice transcription failed. Check the destination in Settings → Voice."),
    );
  }
  const hasConsent = bindAudioGrant(grantId);
  if (!hasConsent()) throw consentError();
  const pcm = { s16le: bytes.subarray(44) };
  const { speechLanguage, speechCustomWords, speechSilenceFiltering } = getClientSettings();
  const options = {
    speechLanguage,
    speechCustomWords,
    speechSilenceFiltering,
    speechTranslateToEnglish: false,
    speechRemoveFillerWords: false,
  };
  try {
    const result = await runEnvironmentSpeech(
      destination.kind === "cloud"
        ? transcribeCloudPcm(prepared, destination.provider, pcm, options, hasConsent)
        : transcribeEnvironmentPcm(prepared, pcm, options, hasConsent),
    );
    return result.text.trim();
  } catch (cause) {
    if (!hasConsent()) throw consentError();
    if (isVoiceTranscriptionError(cause)) throw cause;
    throw translatableError(
      msg("Voice transcription failed. Check the destination in Settings → Voice."),
    );
  }
}

// A failed upload or post can be retried from the same draft without paying for transcription again.
const drafts = new WeakMap<
  File,
  {
    environmentId: EnvironmentId;
    grantId: string;
    transcript: Promise<string>;
    upload?: Promise<string>;
  }
>();

export async function prepareGroupVoice(
  environmentId: EnvironmentId,
  file: File,
  durationMs: number,
  peaks: readonly number[],
): Promise<GroupVoiceNote> {
  if (
    file.type !== "audio/wav" ||
    file.size <= 44 ||
    file.size > 9_600_044 ||
    file.size % 2 !== 0 ||
    !Number.isInteger(durationMs) ||
    durationMs < 1 ||
    durationMs > 300_000 ||
    Math.abs((file.size - 44) / 32 - durationMs) > 1 ||
    peaks.length !== 36 ||
    !peaks.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
  )
    throw recordingError();
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
    throw translatableError(msg("This connection cannot upload attachments."));
  const grant = readAudioChoice();
  if (!grant || grant === "off") throw consentError();
  let draft = drafts.get(file);
  if (draft && (draft.environmentId !== environmentId || draft.grantId !== grant.id))
    throw translatableError(msg("The voice destination changed. Record a new voice note."));
  if (!draft) {
    draft = {
      environmentId,
      grantId: grant.id,
      transcript: transcribe(file, grant.id).catch((cause) => {
        drafts.delete(file);
        throw cause;
      }),
    };
    drafts.set(file, draft);
  }
  const transcript = await draft.transcript;
  if (!transcript) throw translatableError(msg("No speech was detected."));
  if (transcript.length > GROUP_CHAT_MESSAGE_MAX_CHARS)
    throw translatableError(
      msg("The voice note and caption are too long. Shorten the caption or record a shorter note."),
    );
  const consent = bindAudioGrant(grant.id);
  if (!consent()) throw consentError();
  const info = {
    type: "file" as const,
    name: "Voice.wav",
    mimeType: file.type,
    sizeBytes: file.size,
  };
  const current = draft;
  current.upload ??= uploadStandaloneFile(environmentId, { ...info, id: randomUUID(), file }).catch(
    (cause) => {
      delete current.upload;
      throw cause;
    },
  );
  const id = await current.upload;
  if (!consent()) throw consentError();
  return { attachment: { ...info, id }, durationMs, peaks, transcript };
}
