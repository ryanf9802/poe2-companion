// The panel's microphone (decision 0034): open only while recording, 16 kHz mono samples at the end, nothing kept.

import { rms, RATE } from "../../engine/voice/audio";

export interface Recording {
  /** Close the microphone and give the audio. */
  stop(): Promise<Float32Array>;
  /** Close the microphone and forget the audio. */
  abort(): void;
}
/** `level`: called every twentieth of a second with how loud the last stretch was (0..1). */
export type Mic = (level: (value: number, now: number) => void) => Promise<Recording>;

export const realMic: Mic = async (level) => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
  const release = (): void => stream.getTracks().forEach((t) => t.stop());
  let recorder: MediaRecorder;
  let meter: AudioContext;
  try {
    recorder = new MediaRecorder(stream);
    meter = new AudioContext();
  } catch (err) {
    release();
    throw err;
  }
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const analyser = meter.createAnalyser();
  analyser.fftSize = 2048;
  meter.createMediaStreamSource(stream).connect(analyser);
  const window_ = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(window_);
    level(rms(window_), performance.now());
  }, 50);
  recorder.start();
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
    async stop() {
      await end();
      if (!chunks.length) return new Float32Array(0);
      // A context at 16 kHz resamples as it decodes.
      const decoder = new AudioContext({ sampleRate: RATE });
      try {
        const audio = await decoder.decodeAudioData(await new Blob(chunks).arrayBuffer());
        return audio.getChannelData(0).slice();
      } finally {
        chunks.length = 0;
        void decoder.close();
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
    const quiet = pretend.silent || (pretend.quietAfterMs !== undefined && performance.now() - started > pretend.quietAfterMs);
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
    async stop() {
      close();
      const samples = new Float32Array(RATE);
      if (!pretend.silent) for (let i = RATE / 4; i < (RATE * 3) / 4; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE);
      return samples;
    },
    abort: close,
  };
};
