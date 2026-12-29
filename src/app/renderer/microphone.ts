// The panel's microphone (decision 0034): open only while recording, 16 kHz mono samples at the end, nothing kept.

import { rms, RATE } from "../../engine/voice/audio";

export interface Recording {
  /** The audio recorded so far; recording goes on. */
  sofar(): Promise<Float32Array>;
  /** Close the microphone and give the audio. */
  stop(): Promise<Float32Array>;
  /** Close the microphone and forget the audio. */
  abort(): void;
}
/** `level`: called every twentieth of a second with how loud the last stretch was (0..1). */
export type Mic = (level: (value: number, now: number) => void) => Promise<Recording>;

export const realMic: Mic = async (level) => {
  // No echo cancelling or noise suppression: they are made for calls, take a moment to settle and eat quiet consonants, the start of the first word
  // most of all. The speech engine copes with noise better than with their cuts.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true }, video: false });
  const release = (): void => stream.getTracks().forEach((t) => t.stop());
  let recorder: MediaRecorder;
  let meter: AudioContext;
  const chunks: Blob[] = [];
  try {
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => chunks.push(e.data);
    // Recording starts before anything else is set up: nothing said from here on is lost. In pieces, so that it can be read while it goes on.
    recorder.start(200);
    meter = new AudioContext();
  } catch (err) {
    release();
    throw err;
  }
  const analyser = meter.createAnalyser();
  analyser.fftSize = 2048;
  meter.createMediaStreamSource(stream).connect(analyser);
  const window_ = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(window_);
    level(rms(window_), performance.now());
  }, 50);
  const decode = async (parts: readonly Blob[]): Promise<Float32Array> => {
    if (!parts.length) return new Float32Array(0);
    // Decoding into a 16 kHz context resamples.
    const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await new Blob([...parts]).arrayBuffer());
    return audio.getChannelData(0).slice();
  };
  let ended: Promise<void> | undefined;
  const end = (): Promise<void> => {
    ended ??= new Promise<void>((resolve) => {
      clearInterval(timer);
      recorder.onstop = () => resolve();
      recorder.stop();
    }).finally(() => {
      release();
      void meter.close();
    });
    return ended;
  };
  return {
    sofar: () => decode(chunks),
    async stop() {
      await end();
      try {
        return await decode(chunks);
      } finally {
        chunks.length = 0;
      }
    },
    abort() {
      void end().then(() => (chunks.length = 0));
    },
  };
};

/** What the app test can set on the page to shape the pretend recording, and read from it. */
interface Pretend {
  /** Microphones open right now, and opened in all. */
  open: number;
  opened: number;
  /** Nothing but silence is recorded. */
  silent?: boolean;
  /** Opening the microphone fails, as with none plugged in. */
  broken?: boolean;
  /** The talking stops after this many ms (for the mic button's auto stop). */
  quietAfterMs?: number;
  /** Talks this long, then pauses for `pauseMs`, over and over; unset: talks without stopping. */
  talkMs?: number;
  pauseMs?: number;
}
export const pretend: Pretend = { open: 0, opened: 0 };
(globalThis as { __mic?: Pretend }).__mic = pretend;

/** The app test's microphone: a second of tone (or silence). It never touches a real device. */
export const pretendMic: Mic = async (level) => {
  if (pretend.broken) throw new DOMException("Requested device not found", "NotFoundError");
  pretend.open++;
  pretend.opened++;
  const started = performance.now();
  const timer = setInterval(() => {
    const since = performance.now() - started;
    const pausing = pretend.talkMs !== undefined && since % (pretend.talkMs + (pretend.pauseMs ?? 600)) > pretend.talkMs;
    const quiet = pretend.silent || pausing || (pretend.quietAfterMs !== undefined && since > pretend.quietAfterMs);
    level(quiet ? 0 : 0.2, performance.now());
  }, 50);
  let open = true;
  const close = (): void => {
    if (!open) return;
    open = false;
    clearInterval(timer);
    pretend.open--;
  };
  return {
    // As much tone as time has passed.
    async sofar() {
      const samples = new Float32Array(Math.round(((performance.now() - started) / 1000) * RATE));
      if (!pretend.silent) for (let i = 0; i < samples.length; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE);
      return samples;
    },
    async stop() {
      close();
      const samples = new Float32Array(RATE);
      if (!pretend.silent) for (let i = RATE / 4; i < (RATE * 3) / 4; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE);
      return samples;
    },
    abort: close,
  };
};
