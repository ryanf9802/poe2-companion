// The pinned downloads of voice input (decision 0034). Every file is checked against its SHA-256 before it is used or run.
// To move to a newer whisper.cpp: take the URL of the official `whisper-bin-x64.zip` of a ggml-org/whisper.cpp release, hash the zip and the
// files named here, run `npm run voice:bench`, and update the decision record.

export interface Pin {
  name: string;
  size: number;
  sha256: string;
}

export interface Download extends Pin {
  url: string;
}

/** ggml-org/whisper.cpp release b5907 (the build of v1.9.6): the official CPU-only Windows x64 build. */
export const ENGINE: Download = {
  name: "whisper-bin-x64.zip",
  url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
  size: 9168428,
  sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
};

/** The only files taken out of the zip, each checked again before every start of the engine. The CPU backends are picked at run time by the processor. */
export const ENGINE_FILES: readonly Pin[] = [
  { name: "whisper-server.exe", size: 747520, sha256: "214418f6705775f8a10fa21f9e4c76f1cd64b3446253cb4d6d9ce0d7c54e9292" },
  { name: "whisper.dll", size: 1315840, sha256: "9b97c86cc0980bf630c673916b2ab7a3f8f591bc8ed59361210d21d111b61e79" },
  { name: "ggml.dll", size: 62464, sha256: "854b3c776bf7b5dfe12dc64206a81fece241582d49adff87346b934e1f006361" },
  { name: "ggml-base.dll", size: 730112, sha256: "8d39c07aa87336605b9f635a620dca54717a05ee469a0a8360a98548c13f79f0" },
  { name: "ggml-cpu-alderlake.dll", size: 1020928, sha256: "ad8f82b0844638d32ae3430164253c2959c6ced3df91dfe537bf4a4659a78192" },
  { name: "ggml-cpu-cannonlake.dll", size: 1064448, sha256: "ee77279108cabd969f343d59e1b276cd4865e253fd9a95ff2964a3ffc8deb1e1" },
  { name: "ggml-cpu-cascadelake.dll", size: 1069056, sha256: "5fc36128c3fd4bdd9695a15a6fb107f0ddae8dfdfff5ebeb2c164cb86fab6c44" },
  { name: "ggml-cpu-haswell.dll", size: 1021952, sha256: "4f73242546d21ac9d969d7f0b65b59425b6735f200a282217e4bcdb1241b7412" },
  { name: "ggml-cpu-icelake.dll", size: 1069056, sha256: "0c81fb0c1eb667d16704db6769746452204765948e0acccf5a4ac0c24d48de87" },
  { name: "ggml-cpu-sandybridge.dll", size: 1051136, sha256: "7359322839c10611644a5f4905ae2bf94727f0d75199f7952c0156bbc07428a4" },
  { name: "ggml-cpu-skylakex.dll", size: 1064448, sha256: "1677c24c9dfc47e78af1a23151c39d7275198bc6195c6d3c6b303ab845527d48" },
  { name: "ggml-cpu-sse42.dll", size: 854016, sha256: "12750ca1f363f89aac65897eec07e263f529fd4935d0ee12922663c7904b95e2" },
  { name: "ggml-cpu-x64.dll", size: 859136, sha256: "c693e520294a5c4c664676d32a5adbd4dd4afc737abd7f722299833d46807ad1" },
];

export const SERVER_EXE = "whisper-server.exe";

/** The repository the models come from, at a fixed commit. */
const MODELS = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1";

const model = (name: string, size: number, sha256: string): Download => ({ name, size, sha256, url: `${MODELS}/${name}` });

/** The models the bench compares. The app downloads only `MODEL`, chosen by the bench (decision 0034). */
export const BENCH_MODELS: readonly Download[] = [
  model("ggml-tiny.en-q5_1.bin", 32166155, "c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b"),
  model("ggml-tiny.en-q8_0.bin", 43550795, "5bc2b3860aa151a4c6e7bb095e1fcce7cf12c7b020ca08dcec0c6d018bb7dd94"),
  model("ggml-base.en-q5_1.bin", 59721011, "4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f"),
  model("ggml-base.en-q8_0.bin", 81781811, "a4d4a0768075e13cfd7e19df3ae2dbc4a68d37d36a7dad45e8410c9a34f8c87e"),
  model("ggml-small.en-q5_1.bin", 190098681, "bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30"),
  model("ggml-small.en-q8_0.bin", 264477561, "67a179f608ea6114bd3fdb9060e762b588a3fb3bd00c4387971be4d177958067"),
];

export const MODEL: Download = BENCH_MODELS.find((m) => m.name === "ggml-base.en-q5_1.bin")!;
