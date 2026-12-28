import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Hash from "effect/Hash";
import { UserRoundIcon } from "lucide-react";
import { useState } from "react";
import { isElectron } from "../../env";
import { cn } from "../../lib/utils";

const tones = [
  "text-sky-900 dark:text-sky-200",
  "text-amber-900 dark:text-amber-200",
  "text-violet-900 dark:text-violet-200",
  "text-rose-900 dark:text-rose-200",
  "text-cyan-900 dark:text-cyan-200",
  "text-orange-900 dark:text-orange-200",
  "text-fuchsia-900 dark:text-fuchsia-200",
  "text-indigo-900 dark:text-indigo-100",
];

export function senderTone(id: ThreadId | null) {
  if (!id) return "text-group-owner";
  return tones[(Hash.string(id) >>> 16) % tones.length]!;
}

function identicon(id: ThreadId) {
  const bits = Hash.string(id);
  let path = "";
  for (let y = 0; y < 5; y++) {
    const row = (bits >>> (3 * y)) & 7 || 2;
    for (let x = 0; x < 5; x++) {
      if (row & (1 << Math.min(x, 4 - x))) path += `M${x} ${y}h1v1h-1Z`;
    }
  }
  return path;
}

const portraitSize = "size-7 @lg/message:size-9";
export function MessagePortrait({ id, continued }: { id: ThreadId | null; continued: boolean }) {
  return continued ? (
    <span aria-hidden className={cn("shrink-0", portraitSize)} />
  ) : (
    <GroupAvatar id={id} portrait />
  );
}

export function GroupAvatar({
  id,
  portrait = false,
  compact = false,
  badge = false,
}: {
  id: ThreadId | null;
  portrait?: boolean;
  compact?: boolean;
  badge?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      aria-hidden
      data-message-portrait={portrait ? "" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-group-label shadow-sm",
        badge
          ? "size-5 ring-1 ring-inset ring-group-ink/20"
          : compact
            ? "size-8 ring-2 ring-background"
            : cn(
                "ring-1 ring-group-ink/40",
                portrait ? portraitSize : "size-9 @lg/message:size-10",
              ),
        senderTone(id),
      )}
    >
      {id ? (
        <svg
          viewBox="0 0 5 5"
          className={compact ? "size-1/2 fill-current" : "size-3/5 fill-current"}
        >
          <path d={identicon(id)} />
        </svg>
      ) : isElectron && !failed ? (
        <img
          src="/group-avatar.jpg"
          alt=""
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <UserRoundIcon className="size-6" />
      )}
    </span>
  );
}
