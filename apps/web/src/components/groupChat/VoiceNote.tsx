import { type GroupVoiceNote } from "@t3tools/contracts/groupChat";
import { T } from "gt-react";
import { ChevronDownIcon, MicIcon } from "lucide-react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { GroupVoicePlayer } from "./GroupVoicePlayer";

export function VoiceNoteLabel({ durationMs }: { durationMs: number }) {
  const seconds = Math.ceil(durationMs / 1000);
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      <MicIcon aria-hidden className="size-3.5 shrink-0" />
      <T>Voice note</T>
      <bdi dir="ltr" className="tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </bdi>
    </span>
  );
}

export function VoiceNote({ voice, messageId }: { voice: GroupVoiceNote; messageId?: string }) {
  return (
    <div className="w-72 max-w-full min-w-0">
      <GroupVoicePlayer voice={voice} {...(messageId ? { messageId } : {})} />
      <Collapsible>
        <CollapsibleTrigger className="group/transcript flex min-h-7 items-center gap-1 rounded-md text-xs font-medium hover:underline focus-visible:ring-2 focus-visible:ring-current focus-visible:ring-inset">
          <ChevronDownIcon
            aria-hidden
            className="size-3.5 motion-safe:transition-transform motion-safe:spring-moderate group-aria-expanded/transcript:rotate-180"
          />
          <T>Transcript</T>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <p
            dir="auto"
            className="max-h-[min(32dvh,16rem)] overflow-y-auto overscroll-contain pb-1.5 text-sm whitespace-pre-wrap wrap-anywhere"
          >
            {voice.transcript}
          </p>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
