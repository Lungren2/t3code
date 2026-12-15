import type { ThreadId } from "@t3tools/contracts";
import * as Hash from "effect/Hash";
import { UserRoundIcon } from "lucide-react";
import { useState } from "react";
import { isElectron } from "../../env";
import { cn } from "../../lib/utils";

const tones = [
  "text-sky-800 dark:text-sky-200",
  "text-amber-900 dark:text-amber-200",
  "text-violet-800 dark:text-violet-200",
  "text-rose-800 dark:text-rose-200",
  "text-cyan-800 dark:text-cyan-200",
  "text-orange-900 dark:text-orange-200",
  "text-fuchsia-800 dark:text-fuchsia-200",
  "text-indigo-800 dark:text-indigo-100",
];

export function senderTone(id: ThreadId | null) {
  if (!id) return "text-emerald-800 dark:text-emerald-200";
  return tones[(Hash.string(id) >>> 16) % tones.length]!;
}

function identicon(id: ThreadId) {
  const bits = Hash.string(id);
  let path = "";
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) {
      const bit = y * 3 + Math.min(x, 4 - x);
      if (bits & (1 << bit) || bit === 8) path += `M${x} ${y}h1v1h-1Z`;
    }
  }
  return path;
}

export function GroupAvatar({ id }: { id: ThreadId | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      aria-hidden
      className={cn(
        "mt-1 inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-background shadow-sm ring-1 ring-foreground/25 @lg/message:size-12",
        senderTone(id),
      )}
    >
      {id ? (
        <svg viewBox="0 0 5 5" className="size-3/5 fill-current">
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
