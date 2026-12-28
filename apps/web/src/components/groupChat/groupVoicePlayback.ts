import { type GroupVoiceNote } from "@t3tools/contracts/groupChat";

export interface VoiceTrack {
  id: string;
  voice: GroupVoiceNote;
  messageId?: string;
  element: HTMLElement;
}

export interface VoicePosition {
  track: VoiceTrack;
  seconds: number;
  status: "loading" | "playing" | "paused" | "failed";
  floating: boolean;
}

// One transport per open room. The floating controls and the original bubble
// operate the same media element, including while its URL is being requested.
export class GroupVoicePlayback {
  private readonly listeners = new Set<() => void>();
  private readonly rows = new Map<string, VoiceTrack>();
  private audio: HTMLAudioElement | null = null;
  private observer: IntersectionObserver | null = null;
  private position: VoicePosition | null = null;
  private request = 0;

  constructor(
    private readonly url: (voice: GroupVoiceNote) => Promise<string>,
    private readonly speed: () => number,
    private readonly finished: (track: VoiceTrack) => string | undefined,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.position;

  register(track: VoiceTrack) {
    if (track.messageId) this.rows.set(track.messageId, track);
    return () => {
      if (track.messageId) this.rows.delete(track.messageId);
      if (this.position?.track.element === track.element) this.stop();
    };
  }

  private publish(position: VoicePosition | null) {
    this.position = position;
    for (const listener of this.listeners) listener();
  }

  private update(change: Partial<VoicePosition>) {
    if (this.position) this.publish({ ...this.position, ...change });
  }

  private reset() {
    this.request++;
    this.observer?.disconnect();
    this.observer = null;
    if (!this.audio) return;
    this.audio.onplaying =
      this.audio.onpause =
      this.audio.onended =
      this.audio.ontimeupdate =
      this.audio.onerror =
        null;
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
  }

  stop() {
    this.reset();
    this.publish(null);
  }

  setRate(rate: number) {
    if (this.audio) this.audio.defaultPlaybackRate = this.audio.playbackRate = rate;
  }

  seek(seconds: number) {
    if (this.audio?.src && !this.audio.error) this.audio.currentTime = seconds;
    this.update({ seconds });
  }

  toggle(track: VoiceTrack, from: number) {
    const current = this.position;
    if (current?.track.element === track.element) {
      if (current.status === "loading" || current.status === "playing") {
        this.request++;
        this.audio?.pause();
        this.update({ status: "paused" });
        return;
      }
      if (current.status === "paused" && this.audio?.src && !this.audio.error) {
        void this.play(this.audio, ++this.request);
        return;
      }
    }
    void this.start(track, from);
  }

  private async play(audio: HTMLAudioElement, request: number) {
    this.update({ status: "loading" });
    try {
      await audio.play();
    } catch {
      if (request === this.request) this.update({ status: "failed" });
    }
  }

  private async start(track: VoiceTrack, seconds: number) {
    this.reset();
    const request = this.request;
    const audio = (this.audio ??= new Audio());
    this.publish({ track, status: "loading", seconds, floating: false });
    this.observer = new IntersectionObserver(([entry]) => {
      if (entry && this.position?.track === track) this.update({ floating: !entry.isIntersecting });
    });
    this.observer.observe(track.element);

    try {
      const src = await this.url(track.voice);
      if (request !== this.request) return;
      audio.onplaying = () => this.update({ status: "playing" });
      audio.onpause = () => {
        if (audio.paused && !audio.error && !audio.ended) this.update({ status: "paused" });
      };
      audio.onerror = () => this.update({ status: "failed" });
      audio.ontimeupdate = () => this.update({ seconds: audio.currentTime });
      audio.onended = () => {
        const id = this.finished(track);
        const next = id && this.rows.get(id);
        if (next) void this.start(next, 0);
        else this.stop();
      };
      audio.src = src;
      this.setRate(this.speed());
      audio.currentTime = this.position?.seconds ?? seconds;
      await this.play(audio, request);
    } catch {
      if (request === this.request) this.update({ status: "failed" });
    }
  }
}
