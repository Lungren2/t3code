import { useGT } from "gt-react";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { isElectron } from "../../env";

const LocalName = createContext("");

export function GroupProfile({ children }: { children: ReactNode }) {
  const [name, setName] = useState("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the desktop-local profile once per open conversation and cancel the protocol request on unmount.
  useEffect(() => {
    if (!isElectron) return;
    const controller = new AbortController();
    void fetch("/group-name.txt", { signal: controller.signal })
      .then((response) => (response.ok ? response.text() : ""))
      .then((value) => setName(value.trim().slice(0, 80)))
      .catch(() => {}); // A local display name is optional.
    return () => controller.abort();
  }, []);
  return <LocalName value={name}>{children}</LocalName>;
}

export function useGroupName() {
  const gt = useGT();
  return use(LocalName) || gt`You`;
}
