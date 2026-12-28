import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type GroupChatMessage, type GroupVoiceNote } from "@t3tools/contracts/groupChat";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { HeadphonesIcon, PauseIcon, PlayIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { createContext, use, useId, useState, useSyncExternalStore, type ReactNode } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { assetEnvironment } from "~/state/assets";
import { readPreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { resolveFileAttachmentUrl } from "../ChatView.logic";
import { waveformBars } from "../files/voiceWaveform";
import { Button, InlineButton } from "../ui/button";
import { GroupVoicePlayback, type VoicePosition, type VoiceTrack } from "./groupVoicePlayback";

const speedSchema = Schema.Literals([1, 1.5, 2]);
const playedSchema = Schema.Array(Schema.String);

interface Playback {
  player: GroupVoicePlayback;
  speed: number;
  changeSpeed: () => void;
  played: ReadonlySet<string>;
}

const PlaybackContext = createContext<Playback | null>(null);

export function usePauseGroupVoice() {
  const playback = use(PlaybackContext);
  return useStableCallback(() => {
    const current = playback?.player.getSnapshot();
    if (current && (current.status === "playing" || current.status === "loading")) {
      playback?.player.toggle(current.track, current.seconds);
    }
  });
}

export function GroupVoiceProvider({
  environmentId,
  messages,
  children,
}: {
  environmentId: EnvironmentId;
  messages: readonly GroupChatMessage[];
  children: ReactNode;
}) {
  const [speed, setSpeed] = useLocalStorage("t3code:group-voice-speed", 1, speedSchema);
  const [played, setPlayed] = useLocalStorage(
    `t3code:group-voice-played:${environmentId}`,
    [],
    playedSchema,
  );
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const url = useStableCallback(async ({ attachment }: GroupVoiceNote) => {
    const connection = readPreparedConnection(environmentId);
    if (!connection) throw new Error("Offline");
    return resolveFileAttachmentUrl({
      environmentId,
      attachment,
      httpBaseUrl: connection.httpBaseUrl,
      createAssetUrl,
    });
  });
  const currentSpeed = useStableCallback(() => speed);
  const finished = useStableCallback((track: VoiceTrack) => {
    const id = track.voice.attachment.id;
    setPlayed((previous) => [id, ...previous.filter((item) => item !== id)].slice(0, 256));
    if (!track.messageId) return;
    const index = messages.findIndex((message) => message.id === track.messageId);
    if (index < 0) return;
    const next = messages[index + 1];
    return next?.voice ? next.id : undefined;
  });
  const [player] = useState(() => new GroupVoicePlayback(url, currentSpeed, finished));
  const changeSpeed = () => {
    const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    player.setRate(next);
    setSpeed(next);
  };
  return (
    <PlaybackContext value={{ player, speed, changeSpeed, played: new Set(played) }}>
      {children}
      <FloatingPlayer />
    </PlaybackContext>
  );
}

function FloatingPlayer() {
  const gt = useGT();
  const { player } = use(PlaybackContext)!;
  const position = useSyncExternalStore(player.subscribe, player.getSnapshot);
  if (!position?.floating) return null;
  const { track } = position;
  return (
    <div className="absolute inset-x-3 top-2 z-10 mx-auto w-fit max-w-[calc(100%-1.5rem)] rounded-2xl border bg-popover px-3 pt-1 pb-2 text-popover-foreground shadow-lg">
      <div className="flex items-center justify-between gap-2 text-xs">
        <InlineButton
          onClick={() => {
            track.element.scrollIntoView({ block: "center" });
            track.element.focus({ preventScroll: true });
          }}
        >
          {gt`Go to voice note`}
        </InlineButton>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Stop playback`}
          onClick={() => player.stop()}
        >
          <XIcon />
        </Button>
      </div>
      <VoiceControls track={track} position={position} />
    </div>
  );
}

export function GroupVoicePlayer({
  voice,
  messageId,
}: {
  voice: GroupVoiceNote;
  messageId?: string;
}) {
  const id = useId();
  const { player } = use(PlaybackContext)!;
  const position = useSyncExternalStore(player.subscribe, () => {
    const current = player.getSnapshot();
    return current?.track.id === id ? current : null;
  });
  const [track, setTrack] = useState<VoiceTrack | null>(null);
  const mount = useStableCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const row = { id, voice, element, ...(messageId ? { messageId } : {}) };
    setTrack(row);
    return player.register(row);
  });
  return (
    <div
      key={voice.attachment.id}
      tabIndex={-1}
      ref={mount}
      className="w-72 max-w-full rounded-md focus-visible:outline-2"
    >
      {track && <VoiceControls track={track} position={position} />}
    </div>
  );
}

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function VoiceControls({ track, position }: { track: VoiceTrack; position: VoicePosition | null }) {
  const gt = useGT();
  const { speed, changeSpeed, player, played } = use(PlaybackContext)!;
  const { voice } = track;
  const [offset, setOffset] = useState(0);
  const duration = voice.durationMs / 1000;
  const elapsed = Math.min(duration, position?.seconds ?? offset);
  const active = position?.status === "playing" || position?.status === "loading";
  const failed = position?.status === "failed";
  const Icon = failed ? RotateCcwIcon : active ? PauseIcon : PlayIcon;
  const label = active ? gt`Pause recording` : gt`Play recording`;
  return (
    <div className="flex w-72 max-w-full items-center gap-2 py-1 tabular-nums" dir="ltr">
      <Button
        variant="secondary"
        size="icon-sm-pill"
        aria-label={label}
        aria-busy={position?.status === "loading"}
        onClick={() => {
          player.toggle(track, elapsed);
          setOffset(0);
        }}
      >
        <Icon className={failed ? undefined : "fill-current"} />
      </Button>
      <div className="@container/voice min-w-0 flex-1">
        <div className="relative flex h-8 items-center justify-between rounded-sm has-focus-visible:outline-2">
          {waveformBars.map((key, index) => (
            <span
              key={key}
              aria-hidden
              className="w-[2%] max-w-[3px] rounded-full bg-current"
              style={{
                height: 3 + 23 * (voice.peaks[index] ?? 0),
                opacity: index / waveformBars.length < elapsed / duration ? 1 : 0.42,
              }}
            />
          ))}
          <span
            aria-hidden
            className="pointer-events-none absolute size-2 -translate-x-1/2 rounded-full bg-current"
            style={{ left: `${(elapsed / duration) * 100}%` }}
          />
          <input
            type="range"
            className="absolute inset-0 m-0 size-full cursor-pointer opacity-0"
            aria-label={gt`Recording playback position`}
            aria-valuetext={clock(elapsed)}
            min={0}
            max={duration}
            step={0.01}
            value={elapsed}
            onChange={(event) => {
              const value = event.currentTarget.valueAsNumber;
              if (position) player.seek(value);
              else setOffset(value);
            }}
          />
        </div>
        <div className="flex items-center gap-1 text-2xs leading-4">
          {failed ? (
            <span role="alert">{gt`Audio unavailable`}</span>
          ) : (
            <>
              <span>{clock(elapsed)}</span>
              {played.has(voice.attachment.id) && (
                <span className="flex min-w-0 items-center gap-0.5">
                  <HeadphonesIcon aria-hidden className="size-3 shrink-0" />
                  <span className="truncate @max-[8rem]/voice:sr-only">{gt`Played`}</span>
                </span>
              )}
              <span className="ms-auto">−{clock(Math.ceil(duration - elapsed))}</span>
            </>
          )}
        </div>
      </div>
      <Button
        variant="ghost"
        size="xs-pill"
        aria-label={gt`Playback speed: ${{ speed }}×`}
        onClick={changeSpeed}
      >
        <span className="inline-block w-7">{speed}×</span>
      </Button>
    </div>
  );
}
