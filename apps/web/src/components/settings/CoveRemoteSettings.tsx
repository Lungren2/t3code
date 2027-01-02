import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { RadioTowerIcon, AtSignIcon, GitBranchIcon } from "lucide-react";
import {
  coveDeviceStore,
  coveRequest,
  pairCove,
  type CoveDevice,
} from "../../connection/coveClient";
import {
  useCove,
  rememberDevice,
  closeCove,
  linkCove,
  type CoveTarget,
} from "../../connection/coveWorkspace";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { CoveExchange } from "./CoveExchange";
import { selectedCoveShare } from "./coveTranscript";
import { useCoveScopes, useCoveError } from "./coveSharing";
import { SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

function Invite({ target, device }: { target: CoveTarget; device: CoveDevice }) {
  const selected = useCoveScopes().find((c) => c.key === target.scope);
  const gt = useGT();
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const describe = useCoveError();
  if (!selected)
    return (
      <p>
        <T>Open a thread in a project with a GitHub remote first.</T>
      </p>
    );
  const login = recipient.trim().replace(/^@/, "");
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm">
        <GitBranchIcon className="size-4 shrink-0 text-muted-foreground" />
        <strong className="truncate">{selected.title}</strong>
        <span className="ms-auto truncate text-xs text-muted-foreground">
          {[...new Set(selected.subjects.map((s) => s.repo))].join(" · ")}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <AtSignIcon className="size-4 text-muted-foreground" />
        <Input
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          maxLength={40}
          disabled={busy}
          aria-label={gt`GitHub username`}
          placeholder={gt`GitHub username`}
        />
      </div>
      <CoveExchange
        key={JSON.stringify([selected.threads.map((t) => t.id), selected.subjects])}
        subjects={selected.subjects}
        sources={selected.threads.map((thread, subject) => ({ thread, subject }))}
        ready={!!login && login.toLowerCase() !== device.login.toLowerCase()}
        busy={busy}
        reply={false}
        peer={login}
        send={async (text, messages) => {
          setBusy(true);
          setError("");
          const result = await settlePromise(async () => {
            const share = selectedCoveShare(selected.subjects, messages);
            const { room } = await coveRequest(device, {
              type: "share",
              title: selected.title,
              subjects: share.subjects,
              recipient: login,
              text,
              messages: share.messages,
            });
            if (!room) throw new Error("incompatible");
            linkCove(
              device,
              room,
              share.indexes
                .map((i) => selected.threads[i]!)
                .map((thread, index) => ({
                  scope: JSON.stringify(["thread", thread.environmentId, thread.id]),
                  index,
                })),
            );
            if (useCove.getState().target === target) closeCove();
          });
          setBusy(false);
          if (result._tag === "Failure") setError(describe(squashAtomCommandFailure(result)));
        }}
      />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
export function CoveRemoteSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  return (
    <SettingsSection
      {...setting("cove-remote")}
      icon={<RadioTowerIcon className="size-4" />}
      description={gt`Share conversations through your own server. Each person keeps their own machine and subscription.`}
    >
      <div className="space-y-3 px-4 py-4 text-sm">
        <CovePanel />
      </div>
    </SettingsSection>
  );
}
function DeviceSettings({ device }: { device: CoveDevice }) {
  const navigate = useNavigate();
  const [screen, setScreen] = useState("list");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const describe = useCoveError();
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    const result = await settlePromise(fn);
    setBusy(false);
    if (result._tag === "Failure") setError(describe(squashAtomCommandFailure(result)));
  }
  async function forget() {
    await coveDeviceStore(null);
    rememberDevice(null);
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">@{device.login}</div>
          <div className="truncate text-xs text-muted-foreground">{device.endpoint}</div>
        </div>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => setScreen(screen === "list" ? "disconnect" : "list")}
        >
          {screen === "list" ? <T>Disconnect</T> : <T>Back</T>}
        </Button>
        <Button size="sm" onClick={() => void navigate({ to: "/shared" })}>
          <T>Shared threads</T>
        </Button>
      </div>
      {screen === "disconnect" && (
        <>
          <p>
            <T>
              Disconnect revokes this device on the server. Forget only removes the local key if the
              server is unreachable.
            </T>
          </p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void perform(forget)}>
              <T>Forget locally</T>
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void perform(async () => {
                  await coveRequest(device, { type: "disconnect" });
                  await forget();
                })
              }
            >
              <T>Disconnect</T>
            </Button>
          </div>
        </>
      )}

      {error && <p role="alert">{error}</p>}
    </>
  );
}
export function CovePanel({ target }: { target?: CoveTarget }) {
  const gt = useGT();
  const describe = useCoveError();
  const device = useCove((s) => s.device);
  const [endpoint, setEndpoint] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize with the device key in IndexedDB.
  useEffect(() => {
    let active = true;
    void coveDeviceStore().then(
      (value) => {
        if (active && useCove.getState().device === undefined) rememberDevice(value);
      },
      () => {
        if (active && useCove.getState().device === undefined) rememberDevice(null);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  async function pair() {
    setBusy(true);
    setError("");
    const result = await settlePromise(async () => {
      const next = await pairCove(endpoint, code);
      try {
        await coveDeviceStore(next);
      } catch {
        await coveRequest(next, { type: "disconnect" }).catch(() => undefined);
        throw new Error("storage");
      }
      setCode("");
      setEndpoint("");
      rememberDevice(next);
    });
    setBusy(false);
    if (result._tag === "Failure") setError(describe(squashAtomCommandFailure(result)));
  }
  if (device)
    return target ? <Invite device={device} target={target} /> : <DeviceSettings device={device} />;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void pair();
      }}
    >
      <label className="block space-y-1.5">
        <span>
          <T>Server address</T>
        </span>
        <Input
          type="url"
          placeholder="https://cove.example.com"
          required
          autoComplete="off"
          value={endpoint}
          disabled={busy}
          onChange={(e) => {
            setEndpoint(e.target.value);
            setCode("");
          }}
        />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1.5">
          <span>
            <T>Pairing code</T>
          </span>
          <Input
            type="password"
            autoComplete="off"
            placeholder={gt`One-time code from your administrator`}
            required
            value={code}
            disabled={busy}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <Button
          type="submit"
          disabled={!endpoint.trim() || !code.trim() || busy || device === undefined}
        >
          {busy ? <T>Connecting…</T> : <T>Pair device</T>}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
