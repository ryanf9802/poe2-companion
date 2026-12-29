// The panel's side of voice input (decision 0034): records, shows where things stand, and hands the words to the box. No DOM and no IPC of its own.

import { encodeWav, MAX_SECONDS, PauseTrigger, RATE, SilenceStop, speechSpan, trimSilence } from "../../engine/voice/audio";
import type { VoiceProgress } from "../voice/transcriber";
import type { Mic, Recording } from "./microphone";

export interface VoiceStatus {
  /** The microphone is open: the key is held, or the mic button was clicked. */
  listening: "hold" | "click" | undefined;
  /** The line shown under the box; empty when there is nothing to say. */
  text: string;
  /** What has been made out so far, to show as provisional text in the box; empty when there is none. */
  preview: string;
}

export interface VoiceDeps {
  mic(): Mic;
  prepare(): Promise<{ ok: boolean; message?: string }>;
  transcribe(wav: Uint8Array): Promise<{ ok: boolean; message?: string; text?: string }>;
  /** The audio so far, written down as `transcribe` would. A failure only means no preview. */
  preview(wav: Uint8Array): Promise<{ ok: boolean; text?: string }>;
  status(status: VoiceStatus): void;
  heard(text: string): void;
  /** Timings of a recording that is being written down, for the log: numbers only. */
  measured?(timing: VoiceTiming): void;
  /** The whole of a recording, untrimmed: only for a developer collecting real recordings. */
  keep?(wav: Uint8Array): void;
}

export interface VoiceTiming {
  /** From the key going down (or the mic button) to the first recorded sound. */
  micMs: number;
  /** Quiet before the first speech; -1 when there was no speech. */
  leadingSilenceMs: number;
  seconds: number;
}

/** An armed microphone that never hears how the press ended is closed after this long. */
export const ARMED_MS = 2000;
export const NOTHING_HEARD = "Didn't catch that. Speak while the key is held or the mic is on.";
export const NO_MIC = "No microphone. Check it is plugged in and Windows lets desktop apps use it.";

export interface VoiceInput {
  /**
   * The hotkey is down and may turn into a hold: the microphone opens at once, so the first word isn't lost. Nothing shows and nothing is done with the
   * sound until `start("hold")`; `discard` throws it away. `at`: when the key went down (epoch ms).
   */
  arm(at?: number): void;
  /** It was a tap: close the armed microphone and forget what it heard. */
  discard(): void;
  /** `at`: when the key went down, for the timings. */
  start(how: "hold" | "click", at?: number): void;
  /** End the recording and write down what was said. */
  stop(): void;
  /** The mic button. */
  toggle(): void;
  /** The panel closed, or the conversation was left: close the microphone and drop what is on its way. */
  cancel(): void;
  progress(p: VoiceProgress): void;
}

interface Take {
  how: "hold" | "click";
  /** Open since the key went down, not yet a hold. */
  armed: boolean;
  /** The microphone would not open. */
  failed: boolean;
  /** When the key went down or the button was clicked (epoch ms). */
  at: number;
  recording?: Recording;
  /** Released before the microphone had opened. */
  over: boolean;
  limit?: ReturnType<typeof setTimeout>;
  /** The engine is ready: previews can be asked for. Never before, so none wait in line behind a download. */
  ready: boolean;
  /** The latest preview, and when the next is due (at a pause in the talking). */
  preview: string;
  trigger: PauseTrigger;
}

export function voiceInput(deps: VoiceDeps): VoiceInput {
  let take: Take | undefined;
  /** Recordings being written down. */
  let pending = 0;
  /** Raised by `cancel`: whatever was started before it is dropped. */
  let epoch = 0;
  let progress: VoiceProgress | undefined;
  let message = "";
  /** A preview request is on its way. Only ever one, whichever recording it belongs to. */
  let previewing = false;
  /** The last preview of the recording being written down: it stays, marked as unfinished, until the words arrive. */
  let finishing = "";

  const getting = (): string => (progress?.stage === "downloading" ? `Getting voice ready… ${Math.round(progress.fraction * 100)}%` : progress ? "Getting voice ready…" : "");
  function show(): void {
    let text = message;
    if (take?.armed) text = pending ? getting() || "Writing it down…" : message;
    else if (take?.recording) {
      text = take.how === "hold" ? "Listening… release the key to finish" : "Listening… click the mic again to finish";
      if (progress?.stage === "downloading") text += ` · ${getting()}`;
    } else if (pending) text = getting() || "Writing it down…";
    else if (take) text = "Starting the microphone…";
    else if (progress) text = getting();
    const shown = take && !take.armed ? take : undefined;
    const preview = shown ? shown.preview : pending && finishing ? `${finishing} …` : "";
    deps.status({ listening: shown?.recording ? shown.how : undefined, text, preview });
  }

  function end(t: Take): void {
    if (t.limit) clearTimeout(t.limit);
  }

  /** Called with each stretch of sound: at a pause after new speech, the recording so far is written down, one request at a time. */
  async function preview(t: Take): Promise<void> {
    if (take !== t || t.armed || !t.recording || !t.ready || previewing || !t.trigger.due()) return;
    previewing = true;
    t.trigger.took();
    try {
      const speech = trimSilence(await t.recording.sofar());
      if (take !== t || !speech) return;
      const result = await deps.preview(encodeWav(speech));
      // The recording ended while this was being written: it is old news, and the words for all of it are on their way.
      if (take !== t || !result.ok || !result.text) return;
      t.preview = result.text;
      show();
    } catch {
      /* the recording goes on; only the final writing reports a failure */
    } finally {
      previewing = false;
    }
  }

  function cancel(): void {
    epoch++;
    if (take) end(take);
    take?.recording?.abort();
    finishing = "";
    take = undefined;
    pending = 0;
    message = "";
    show();
  }

  async function finish(t: Take): Promise<void> {
    if (take !== t || !t.recording) return;
    take = undefined;
    end(t);
    finishing = t.preview;
    const at = epoch;
    pending++;
    show();
    let said = "";
    let problem = "";
    try {
      const stopped = Date.now();
      const samples = await t.recording.stop();
      const span = speechSpan(samples);
      deps.measured?.({
        micMs: Math.max(0, Math.round(stopped - t.at - (samples.length / RATE) * 1000)),
        leadingSilenceMs: span ? Math.round((span.from / RATE) * 1000) : -1,
        seconds: Math.round((samples.length / RATE) * 10) / 10,
      });
      if (at === epoch) deps.keep?.(encodeWav(samples));
      const speech = trimSilence(samples);
      if (speech && at === epoch) {
        const result = await deps.transcribe(encodeWav(speech));
        if (result.ok) said = result.text ?? "";
        else problem = result.message ?? "Voice input didn't work.";
      }
      if (!said && !problem) problem = NOTHING_HEARD;
    } catch {
      problem = "Voice input didn't work.";
    }
    if (at !== epoch) return;
    pending--;
    progress = undefined;
    finishing = "";
    message = problem;
    show();
    if (said) deps.heard(said);
  }

  /** A new take, its microphone opening. */
  function open(how: "hold" | "click", armed: boolean, at = Date.now()): Take {
    const t: Take = { how, armed, failed: false, at, over: false, ready: false, preview: "", trigger: new PauseTrigger() };
    take = t;
    if (armed) t.limit = setTimeout(discard, ARMED_MS);
    const silence = new SilenceStop();
    void deps
      .mic()((level, now) => {
        if (take !== t) return;
        if (how === "click" && silence.update(level, now)) return void finish(t);
        t.trigger.hear(level, now);
        void preview(t);
      })
      .then(
        (recording) => {
          if (take !== t) return recording.abort();
          t.recording = recording;
          if (!t.armed) recorded(t);
        },
        () => {
          if (take !== t) return;
          t.failed = true;
          if (!t.armed) noMic();
        },
      );
    return t;
  }

  function noMic(): void {
    take = undefined;
    message = NO_MIC;
    show();
  }

  /** The take is a recording the player knows about, and its microphone is open. */
  function recorded(t: Take): void {
    t.limit = setTimeout(() => void finish(t), MAX_SECONDS * 1000);
    if (t.over) void finish(t);
    else show();
  }

  function arm(at?: number): void {
    if (!take) open("hold", true, at);
  }

  function discard(): void {
    if (!take?.armed) return;
    end(take);
    take.recording?.abort();
    take = undefined;
  }

  function start(how: "hold" | "click", pressed?: number): void {
    if (take && !take.armed) return;
    message = "";
    const at = epoch;
    const armed = take;
    const t = armed ?? open(how, false, pressed);
    t.armed = false;
    end(t);
    if (t.failed) noMic();
    else if (armed?.recording) recorded(t);
    else show();
    // The engine is got ready while the player talks.
    void deps.prepare().then(
      (result) => {
        if (at !== epoch) return;
        progress = undefined;
        t.ready = result.ok;
        if (!result.ok) {
          // Nothing could be done with a recording: close the microphone and say why.
          cancel();
          message = result.message ?? "Voice input didn't start.";
        }
        show();
      },
      () => undefined,
    );
  }

  function stop(): void {
    if (!take || take.armed) return;
    if (take.recording) void finish(take);
    else take.over = true;
  }

  return {
    arm,
    discard,
    start,
    stop,
    cancel,
    toggle: () => (take && !take.armed ? stop() : start("click")),
    progress(p) {
      progress = p;
      show();
    },
  };
}
