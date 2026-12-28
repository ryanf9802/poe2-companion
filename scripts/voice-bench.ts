// Measures voice input (decision 0034): each question in evals/voice/questions.json is turned into speech (Windows' own text to speech, written to a
// file, never played) or taken from a folder of recordings, and run through whisper.cpp per model, with and without the hint and the name correction.
// Windows only. Needs `npm run data`. Downloads the pinned engine and models (about 700 MB for all of them) into voice-cache/.
//
//   npm run voice:bench -- [--models tiny.en-q5_1,base.en-q8_0] [--recordings <folder of q01.wav ...>] [--threads 8] [--cache <folder>] [--verbose]

import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadGameTables } from "../src/answer/knowledge";
import { install } from "../src/app/voice/install";
import { BENCH_MODELS, ENGINE, ENGINE_FILES } from "../src/app/voice/pins";
import { startServer, voiceThreads } from "../src/app/voice/server";
import { GameDataIndex } from "../src/engine/data/gamedata";
import type { GameData } from "../src/engine/data/types";
import { decodeWav, encodeWav, RATE, trimSilence } from "../src/engine/voice/audio";
import { nameCorrector } from "../src/engine/voice/correct";
import { hasName, wordErrors } from "../src/engine/voice/metrics";
import { gameNames } from "../src/engine/voice/names";
import { cleanTranscript, voicePrompt } from "../src/engine/voice/prompt";

interface Question {
  id: string;
  text: string;
  names: string[];
  item?: { name: string; base: string };
}

const root = path.resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: {
    models: { type: "string" },
    recordings: { type: "string" },
    threads: { type: "string" },
    cache: { type: "string", default: path.join(root, "voice-cache") },
    verbose: { type: "boolean", default: false },
  },
});
const threads = values.threads ? Number(values.threads) : voiceThreads();
const questions = JSON.parse(await readFile(path.join(root, "evals/voice/questions.json"), "utf8")) as Question[];
const wanted = values.models?.split(",");
const models = BENCH_MODELS.filter((m) => !wanted || wanted.includes(m.name.replace(/^ggml-|\.bin$/g, "")));
if (!models.length) throw new Error(`No such model. Known: ${BENCH_MODELS.map((m) => m.name.replace(/^ggml-|\.bin$/g, "")).join(", ")}`);

/** Speak every question into a 16 kHz mono WAV with Windows' text to speech. */
function synthesize(dir: string): void {
  const list = path.join(dir, "say.json");
  const script = `
    Add-Type -AssemblyName System.Speech
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
    foreach ($q in (Get-Content -Raw -Encoding UTF8 $env:SAY_LIST | ConvertFrom-Json)) {
      $voice.SetOutputToWaveFile((Join-Path $env:SAY_DIR ($q.id + ".wav")), $format)
      $voice.Speak($q.text)
    }
    $voice.Dispose()
  `;
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, SAY_LIST: list, SAY_DIR: dir }, stdio: ["ignore", "inherit", "inherit"] });
}

/** A recording as the app would send it: 16 kHz mono (averaged down when recorded higher), silence trimmed. */
async function audioFor(file: string): Promise<Uint8Array> {
  const { samples, rate } = decodeWav(await readFile(file));
  let at16k = samples;
  if (rate !== RATE) {
    const step = rate / RATE;
    at16k = new Float32Array(Math.floor(samples.length / step));
    for (let i = 0; i < at16k.length; i++) {
      const [from, to] = [Math.floor(i * step), Math.max(Math.floor(i * step) + 1, Math.floor((i + 1) * step))];
      at16k[i] = samples.subarray(from, to).reduce((a, b) => a + b, 0) / (to - from);
    }
  }
  return encodeWav(trimSilence(at16k) ?? at16k);
}

let audioDir = values.recordings;
if (!audioDir) {
  audioDir = path.join(os.tmpdir(), "poe2c-voice-bench");
  await mkdir(audioDir, { recursive: true });
  await writeFile(path.join(audioDir, "say.json"), JSON.stringify(questions));
  synthesize(audioDir);
}

const data = JSON.parse(await readFile(path.join(root, "data/game-data.json"), "utf8")) as GameData;
const tables = await loadGameTables(path.join(root, "data"));
if (!tables) throw new Error("No game tables: run `npm run data` first.");
const corrector = nameCorrector(gameNames(new GameDataIndex(data), tables));

const audio = new Map<string, Uint8Array>();
for (const q of questions) {
  const wav = await audioFor(path.join(audioDir, `${q.id}.wav`)).catch(() => undefined);
  if (wav) audio.set(q.id, wav);
}
const asked = questions.filter((q) => audio.has(q.id));
const seconds = asked.map((q) => (audio.get(q.id)!.length - 44) / 2 / RATE).sort((a, b) => a - b);
console.log(`${asked.length} questions (${values.recordings ? "recordings" : "Windows text to speech"}), median ${seconds[Math.floor(seconds.length / 2)]!.toFixed(1)} s of speech; ${threads} of ${os.availableParallelism()} logical processors; ${os.cpus()[0]!.model.trim()}\n`);

const quantile = (sorted: number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
const rows: string[] = [];
for (const model of models) {
  const { engineDir, modelFile } = await install(values.cache, { engine: ENGINE, engineFiles: ENGINE_FILES, model });
  const loadStart = performance.now();
  const server = await startServer(engineDir, modelFile, { threads });
  const loadMs = performance.now() - loadStart;
  try {
    // The first request warms the engine up; it isn't measured.
    await server.transcribe(audio.get(asked[0]!.id)!, "");
    for (const hint of [false, true]) {
      const times: number[] = [];
      const heard: Array<{ q: Question; raw: string }> = [];
      for (const q of asked) {
        const prompt = hint ? voicePrompt(q.item ? [q.item] : []) : "";
        const start = performance.now();
        const text = await server.transcribe(audio.get(q.id)!, prompt);
        times.push(performance.now() - start);
        heard.push({ q, raw: cleanTranscript(text) });
      }
      times.sort((a, b) => a - b);
      for (const correct of [false, true]) {
        let found = 0;
        let names = 0;
        let errors = 0;
        let words = 0;
        for (const { q, raw } of heard) {
          const text = correct ? corrector.correct(raw) : raw;
          const missed = q.names.filter((n) => !hasName(text, n));
          names += q.names.length;
          found += q.names.length - missed.length;
          const w = wordErrors(q.text, text);
          errors += w.errors;
          words += w.words;
          if (values.verbose && w.errors) console.log(`  ${model.name} ${q.id} hint=${hint} fix=${correct}: ${text}`);
        }
        rows.push(
          `| ${model.name.replace(/^ggml-|\.bin$/g, "")} | ${(model.size / 1e6).toFixed(0)} | ${hint ? "yes" : "no"} | ${correct ? "yes" : "no"} | ${((100 * found) / names).toFixed(0)}% (${found}/${names}) | ${((100 * errors) / words).toFixed(1)}% | ${(quantile(times, 0.5) / 1000).toFixed(2)} | ${(quantile(times, 0.9) / 1000).toFixed(2)} | ${(loadMs / 1000).toFixed(1)} |`,
        );
      }
    }
  } finally {
    server.stop();
  }
}
console.log("| Model | MB | Hint | Correction | Names right | WER | Median s | p90 s | Load s |\n|---|---|---|---|---|---|---|---|---|");
console.log(rows.join("\n"));
