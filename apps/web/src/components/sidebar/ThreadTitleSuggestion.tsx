import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type ThreadTitlePolicy } from "@t3tools/contracts/threadTitle";
import { T, useGT } from "gt-react";
import { LightbulbIcon } from "lucide-react";
import { useState } from "react";
import { useThreadNaming } from "../../hooks/useThreadNaming";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";

export function ThreadTitleSuggestion({
  threadRef,
  policy,
}: {
  threadRef: ScopedThreadRef;
  policy: ThreadTitlePolicy;
}) {
  const gt = useGT();
  const change = useThreadNaming();
  const [busy, setBusy] = useState(false);
  const decide = async (action: "naming:accept" | "naming:decline") => {
    if (busy) return;
    setBusy(true);
    try {
      await change(threadRef, policy, action);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="icon-tiny" variant="ghost" />}
        aria-label={gt`Review suggested title`}
        title={gt`Review suggested title`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <LightbulbIcon aria-hidden className="size-3.5 text-info-foreground" />
      </PopoverTrigger>
      <PopoverPopup
        side="right"
        align="start"
        width="sm"
        touchBackdrop
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <PopoverTitle>
          <T>Suggested title</T>
        </PopoverTitle>
        <p dir="auto" className="mt-2 text-sm wrap-anywhere">
          {policy.suggestion}
        </p>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button
            size="compact"
            variant="outline"
            disabled={busy}
            onClick={() => void decide("naming:decline")}
          >
            <T>Decline</T>
          </Button>
          <Button size="compact" disabled={busy} onClick={() => void decide("naming:accept")}>
            <T>Accept</T>
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
