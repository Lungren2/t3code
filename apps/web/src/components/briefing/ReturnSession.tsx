import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import * as Schema from "effect/Schema";
import { readLocalStorageValue, setLocalStorageItem } from "../../hooks/useLocalStorage";

const key = "t3code:briefing:last-active";
const ReturnContext = createContext<number | null>(null);
export const useReturnTime = () => useContext(ReturnContext);

export function ReturnSession({ children }: { children: ReactNode }) {
  const [since] = useState(() => {
    const previous = readLocalStorageValue(key, 0, Schema.Number);
    const now = Date.now();
    return previous > 0 && previous < now ? previous : now - 86_400_000;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Track human activity, never streaming tokens or background refreshes.
  useEffect(() => {
    let last = Date.now();
    let saved = 0;
    const save = () => {
      try {
        setLocalStorageItem(key, last, Schema.Number);
        saved = last;
      } catch {
        /* Session-only in restricted storage. */
      }
    };
    const active = () => {
      if (document.hidden) return;
      const now = Date.now();
      last = now;
      if (last - saved > 60_000) save();
    };
    const visibility = () => (document.hidden ? save() : active());
    active();
    window.addEventListener("focus", active);
    window.addEventListener("pointerdown", active, true);
    window.addEventListener("keydown", active, true);
    window.addEventListener("wheel", active, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("focus", active);
      window.removeEventListener("pointerdown", active, true);
      window.removeEventListener("keydown", active, true);
      window.removeEventListener("wheel", active);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", save);
    };
  }, []);
  return <ReturnContext value={since}>{children}</ReturnContext>;
}
