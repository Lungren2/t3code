import { type GroupChatMessage } from "@t3tools/contracts/groupChat";

// Agents and older clients read the transcript at the end of the message text.
// Only undo the exact server join; the caption can itself quote the transcript.
export function groupMessageCaption({ text, voice }: Pick<GroupChatMessage, "text" | "voice">) {
  if (!voice) return text;
  if (text === voice.transcript) return "";
  const suffix = "\n" + voice.transcript;
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}
