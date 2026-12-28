// The panel's side of voice input (decision 0034): records, shows where things stand, and hands the words to the box. No DOM and no IPC of its own.

import { encodeWav, MAX_SECONDS, SilenceStop, trimSilence } from "../../engine/voice/audio";
import type { VoiceProgress } from "../voice/transcriber";
import type { Mic, Recording } from "./microphone";

export interface VoiceStatus {
  /** The microphone is open: the key is held, or the mic button was clicked. */
  listening: "hold" | "click" | undefined;
  /** The line shown under the box; empty when there is nothing to say. */
  text: string;
}

export interface VoiceDeps {
  mic(): Mic;
  prepare(): Promise<{ ok: boolean; message?: string }>;
  transcribe(wav: Uint8Array): Promise<{ ok: boolean; message?: string; text?: string }>;
  status(status: VoiceStatus): void;
  heard(text: string): void;
}

export const NOTHING_HEARD = "Didn't catch that. Speak while the key is held or the mic is on.";
export const NO_MIC = "No microphone. Check it is plugged in and Windows lets desktop apps use it.";

export interface VoiceInput {
  start(how: "hold" | "click"): void;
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
  recording?: Recording;
  /** Released before the microphone had opened. */
  over: boolean;
  limit?: ReturnType<typeof setTimeout>;
}

export function voiceInput(deps: VoiceDeps): VoiceInput {
  let take: Take | undefined;
  /** Recordings being written down. */
  let pending = 0;
  /** Raised by `cancel`: whatever was started before it is dropped. */
  let epoch = 0;
  let progress: VoiceProgress | undefined;
  let message = "";

  const getting = (): string => (progress?.stage === "downloading" ? `Getting voice ready… ${Math.round(progress.fraction * 100)}%` : progress ? "Getting voice ready…" : "");
  function show(): void {
    let text = message;
    if (take?.recording) {
      text = take.how === "hold" ? "Listening… release the key to finish" : "Listening… click the mic again to finish";
      if (progress?.stage === "downloading") text += ` · ${getting()}`;
    } else if (pending) text = getting() || "Writing it down…";
    else if (take) text = "Starting the microphone…";
    else if (progress) text = getting();
    deps.status({ listening: take?.recording ? take.how : undefined, text });
  }

  function cancel(): void {
    epoch++;
    if (take?.limit) clearTimeout(take.limit);
    take?.recording?.abort();
    take = undefined;
    pending = 0;
    message = "";
    show();
  }

  async function finish(t: Take): Promise<void> {
    if (take !== t || !t.recording) return;
    take = undefined;
    if (t.limit) clearTimeout(t.limit);
    const at = epoch;
    pending++;
    show();
    let said = "";
    let problem = "";
    try {
      const speech = trimSilence(await t.recording.stop());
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
    message = problem;
    show();
    if (said) deps.heard(said);
  }

  function start(how: "hold" | "click"): void {
    if (take) return;
    const t: Take = { how, over: false };
    take = t;
    message = "";
    const at = epoch;
    show();
    // The engine is got ready while the player talks.
    void deps.prepare().then(
      (result) => {
        if (at !== epoch) return;
        progress = undefined;
        if (!result.ok) {
          // Nothing could be done with a recording: close the microphone and say why.
          cancel();
          message = result.message ?? "Voice input didn't start.";
        }
        show();
      },
      () => undefined,
    );
    const silence = new SilenceStop();
    void deps
      .mic()((level, now) => {
        if (take === t && how === "click" && silence.update(level, now)) void finish(t);
      })
      .then(
        (recording) => {
          if (take !== t) return recording.abort();
          t.recording = recording;
          t.limit = setTimeout(() => void finish(t), MAX_SECONDS * 1000);
          if (t.over) void finish(t);
          else show();
        },
        () => {
          if (take !== t) return;
          take = undefined;
          message = NO_MIC;
          show();
        },
      );
  }

  function stop(): void {
    if (!take) return;
    if (take.recording) void finish(take);
    else take.over = true;
  }

  return {
    start,
    stop,
    cancel,
    toggle: () => (take ? stop() : start("click")),
    progress(p) {
      progress = p;
      show();
    },
  };
}
