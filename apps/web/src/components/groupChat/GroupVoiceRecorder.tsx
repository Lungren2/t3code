import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import { useGT, useMessages } from "gt-react";
import { MicIcon, PauseIcon, PlayIcon, SendIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import { createBrowserPcmCapture } from "../../speech/browserPcmCapture";
import { Button } from "../ui/button";
import { VoiceWaveform } from "../chat/VoiceInputPill";

const limit = 300_000;
const samplesPerMs = 16;

function makeDraft(samples: Float32Array) {
  const peaks = Array.from({ length: 36 }, (_, i) => {
    let peak = 0;
    const end = Math.floor(((i + 1) * samples.length) / 36);
    for (let j = Math.floor((i * samples.length) / 36); j < end; j++)
      peak = Math.max(peak, Math.abs(samples[j]!));
    return peak;
  });
  const max = Math.max(...peaks) || 1;
  const file = new File([encodeSpeechWav(samples)], "Voice.wav", { type: "audio/wav" });
  return {
    file,
    durationMs: Math.max(1, Math.round(samples.length / samplesPerMs)),
    peaks: peaks.map((p) => p / max),
    url: URL.createObjectURL(file),
  };
}

type Draft = ReturnType<typeof makeDraft>;
type Segment = {
  controller: AbortController;
  capture: ReturnType<typeof createBrowserPcmCapture>;
  started: number | null;
  timer?: ReturnType<typeof setInterval>;
};
type Press = { id: number; x: number; y: number; at: number };
function release(segment: Segment) {
  clearInterval(segment.timer);
  segment.controller.abort();
  segment.capture.cancelRecording();
}

async function finishSegment(segment: Segment) {
  const { recorder, deleteRecording } = segment.capture;
  await recorder.stop();
  const uri = recorder.uri;
  if (!uri) return null;
  try {
    const response = await fetch(uri, { signal: segment.controller.signal });
    return new Float32Array(await response.arrayBuffer());
  } finally {
    deleteRecording(uri);
  }
}

export function GroupVoiceRecorder({
  disabled,
  onActiveChange,
  onSend,
}: {
  disabled: boolean;
  onActiveChange: (active: boolean) => void;
  onSend: (file: File, durationMs: number, peaks: readonly number[]) => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [phase, setPhase] = useState<
    "idle" | "starting" | "recording" | "stopping" | "paused" | "sending"
  >("idle");
  const [error, setError] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const pcm = useRef(new Float32Array(0));
  const current = useRef<Segment | null>(null);
  const press = useRef<Press | null>(null);
  const sending = useRef(false);
  const startedByPointer = useRef(false);
  const active = phase !== "idle";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the parent form from also submitting during voice capture.
  useEffect(() => {
    if (!active) return;
    onActiveChange(true);
    return () => onActiveChange(false);
  }, [active, onActiveChange]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Revoke the local audio preview when replaced or unmounted.
  useEffect(
    () => () => {
      if (draft) URL.revokeObjectURL(draft.url);
    },
    [draft],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the microphone and pending permission request on unmount.
  useEffect(
    () => () => {
      const segment = current.current;
      current.current = null;
      if (segment) release(segment);
    },
    [],
  );

  const discard = () => {
    if (sending.current) return;
    press.current = null;
    const segment = current.current;
    current.current = null;
    if (segment) release(segment);
    pcm.current = new Float32Array(0);
    setHeld(false);
    setError(null);
    setDraft(null);
    setElapsed(0);
    setPhase("idle");
  };
  const send = useStableCallback(async (note: Draft) => {
    if (disabled || sending.current) return;
    audio.current?.pause();
    sending.current = true;
    setPhase("sending");
    setError(null);
    try {
      await onSend(note.file, note.durationMs, note.peaks);
      sending.current = false;
      discard();
    } catch (cause) {
      sending.current = false;
      setPhase("paused");
      setError(thrownErrorMessage(cause, m) ?? gt`Voice note not sent.`);
    }
  });
  const failed = (segment: Segment, cause?: unknown) => {
    if (current.current !== segment) return;
    current.current = null;
    release(segment);
    press.current = null;
    setHeld(false);
    setPhase(pcm.current.length ? "paused" : "idle");
    setError(
      thrownErrorMessage(cause, m) ??
        gt`Could not record audio. Check your microphone and try again.`,
    );
  };
  const stop = async (autoSend: boolean) => {
    const segment = current.current;
    if (!segment || segment.started === null) return;
    segment.started = null;
    clearInterval(segment.timer);
    press.current = null;
    setHeld(false);
    setPhase("stopping");
    try {
      const part = await finishSegment(segment);
      if (current.current !== segment) return;
      const previous = pcm.current;
      if (!part || (!part.length && !previous.length)) {
        failed(segment, new Error(gt`No audio recorded.`));
        return;
      }
      const samples = new Float32Array(
        Math.min(limit * samplesPerMs, previous.length + part.length),
      );
      samples.set(previous);
      samples.set(part.subarray(0, samples.length - previous.length), previous.length);
      const note = makeDraft(samples);
      pcm.current = samples;
      current.current = null;
      setElapsed(note.durationMs);
      setDraft(note);
      setPhase("paused");
      if (autoSend && note.durationMs < limit) void send(note);
    } catch (cause) {
      failed(segment, cause);
    }
  };
  const start = async () => {
    if (
      disabled ||
      current.current ||
      sending.current ||
      pcm.current.length >= limit * samplesPerMs
    )
      return;
    audio.current?.pause();
    setError(null);
    setPhase("starting");
    const controller = new AbortController();
    const capture = createBrowserPcmCapture(
      {
        getMicrophoneId: chooseRecordingMicrophone,
        onLevel: setLevel,
        onError: (failure) => failed(segment, failure),
      },
      async () => {
        throw new Error("Voice notes are transcribed only on send.");
      },
    );
    const segment: Segment = { controller, capture, started: null };
    current.current = segment;
    try {
      await capture.recorder.prepareToRecordAsync(controller.signal);
      if (current.current !== segment) return;
      capture.recorder.record();
      segment.started = performance.now();
      setPhase("recording");
      segment.timer = setInterval(() => {
        if (segment.started === null || current.current !== segment) return;
        const ms = pcm.current.length / samplesPerMs + performance.now() - segment.started;
        setElapsed(Math.min(limit, ms));
        if (ms >= limit) void stop(false);
      }, 200);
    } catch (cause) {
      failed(segment, cause);
    }
  };
  const cancel = useStableCallback(discard);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape and focus loss must cancel a press outside the composer.
  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !sending.current) {
        event.preventDefault();
        cancel();
      }
    };
    const blur = () => {
      if (press.current) cancel();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", blur);
    };
  }, [active, cancel]);
  const seconds = Math.floor(elapsed / 1000);
  const recording = phase === "recording";
  const paused = phase === "paused";
  const label = active
    ? recording
      ? gt`Pause recording`
      : gt`Resume recording`
    : gt`Record voice note`;
  return (
    <div className="relative flex min-w-0 items-center gap-1">
      {error && (
        <span
          role="alert"
          className="absolute end-0 bottom-full z-10 mb-11 w-56 rounded-md bg-popover p-2 text-xs text-error-foreground shadow-md"
        >
          {error}
        </span>
      )}
      {active && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Discard voice note`}
            disabled={phase === "sending"}
            onClick={discard}
          >
            <Trash2Icon />
          </Button>
          <span
            className={
              recording ? "text-xs tabular-nums text-error-foreground" : "text-xs tabular-nums"
            }
          >
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          </span>
          {recording && (
            <div className="flex min-w-0 w-12 sm:w-20">
              <VoiceWaveform level={level} />
            </div>
          )}
          {held && (
            <span className="pointer-events-none absolute end-0 bottom-full z-10 whitespace-nowrap rounded-lg bg-popover px-3 py-2 text-xs shadow-md">{gt`← Cancel · ↑ Lock · Release to send`}</span>
          )}
          {paused && draft && (
            <audio
              aria-label={gt`Preview voice note`}
              ref={audio}
              controls
              src={draft.url}
              className="absolute end-0 bottom-full h-10 w-60 max-w-[75vw]"
            />
          )}
        </>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        disabled={
          !held &&
          (disabled ||
            phase === "starting" ||
            phase === "stopping" ||
            phase === "sending" ||
            (paused && elapsed >= limit))
        }
        className="touch-none select-none"
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          startedByPointer.current = !active;
          if (active || disabled) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          press.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            at: performance.now(),
          };
          setHeld(true);
          void start();
        }}
        onPointerMove={(event) => {
          const p = press.current;
          if (!p || p.id !== event.pointerId) return;
          if (p.x - event.clientX >= 68) discard();
          else if (p.y - event.clientY >= 52) {
            press.current = null;
            setHeld(false);
          }
        }}
        onLostPointerCapture={(event) => {
          if (press.current?.id === event.pointerId) discard();
        }}
        onPointerCancel={(event) => {
          if (press.current?.id === event.pointerId) discard();
        }}
        onPointerUp={(event) => {
          const p = press.current;
          if (!p || p.id !== event.pointerId) return;
          press.current = null;
          setHeld(false);
          if (performance.now() - p.at < 300) return;
          if (current.current?.started == null) discard();
          else void stop(true);
        }}
        onClick={(event) => {
          if (event.detail > 0 && startedByPointer.current) return;
          if (recording) void stop(false);
          else if (!active || paused) void start();
        }}
      >
        {recording ? <PauseIcon /> : paused ? <PlayIcon /> : <MicIcon />}
      </Button>
      {active && !held && (
        <Button
          type="button"
          size="icon-sm"
          disabled={disabled || (!paused && !recording)}
          aria-label={gt`Send voice note`}
          onClick={() => {
            if (recording) void stop(true);
            else if (draft) void send(draft);
          }}
        >
          <SendIcon />
        </Button>
      )}
    </div>
  );
}
