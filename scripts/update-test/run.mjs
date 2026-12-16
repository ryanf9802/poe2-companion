// The update test (#94), run by .github/workflows/update-test.yml on Windows with two installers built against a local feed.
// Installs the old version silently, starts it, waits for it to update itself and restart, and checks what the new version's log says.
// Usage: node run.mjs <old installer> <new dir> <port> <old version> <new version> <out dir>
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

const [oldSetup, feedDir, portArg, oldVersion, newVersion, outDir] = process.argv.slice(2);
const port = Number(portArg);
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];
const say = (line) => {
  console.log(line);
  report.push(line);
};
const failures = [];
const check = (ok, what) => {
  say(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures.push(what);
};

// The feed: the new version's files, over plain http on loopback.
const requests = [];
const server = createServer((req, res) => {
  const file = path.join(feedDir, decodeURIComponent(new URL(req.url, "http://x").pathname));
  requests.push(`${req.method} ${req.url}`);
  if (!existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-length": statSync(file).size });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(port, "127.0.0.1", r));

// Where the app keeps its files: the folder name comes from the app's name, which this run reports.
const appData = process.env.APPDATA;
const candidates = ["poe2-companion", "poe2c"].map((n) => path.join(appData, n));
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const planted = {
  "settings.json": JSON.stringify({ hotkey: "F8", showDetails: true }, null, 2),
  "history.json": JSON.stringify({ version: 1, threads: [{ id: "planted-thread", items: [], turns: [{ q: "planted question", a: "planted answer", at: 1700000000000 }], created: 1700000000000, updated: 1700000000000 }] }, null, 1),
};
const hashes = {};
for (const dir of candidates) {
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(planted)) writeFileSync(path.join(dir, name), body);
}
for (const [name, body] of Object.entries(planted)) hashes[name] = createHash("sha256").update(body).digest("hex");

function events() {
  const out = [];
  for (const dir of candidates) {
    const logs = path.join(dir, "logs");
    if (!existsSync(logs)) continue;
    for (const f of readdirSync(logs).sort()) {
      for (const line of readFileSync(path.join(logs, f), "utf8").split("\n")) {
        try {
          out.push({ ...JSON.parse(line), dir });
        } catch {
          /* not a log line */
        }
      }
    }
  }
  return out.sort((a, b) => String(a.t).localeCompare(String(b.t)));
}
async function waitFor(what, test, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = test();
    if (hit) return hit;
    await sleep(2000);
  }
  say(`Timed out waiting for ${what}`);
  return undefined;
}
const mainProcesses = () => {
  const r = spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='poe2c.exe'\" | Where-Object { $_.CommandLine -notmatch '--type=' } | ForEach-Object { \"$($_.ProcessId) $($_.ExecutablePath)\" }"], { encoding: "utf8" });
  return r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
};

let exe;
try {
  say(`Installing ${oldVersion} silently`);
  const setup = spawnSync(oldSetup, ["/S"], { stdio: "inherit" });
  check(setup.status === 0, `silent install of ${oldVersion} exits 0 (${setup.status})`);
  const programs = path.join(process.env.LOCALAPPDATA, "Programs");
  exe = readdirSync(programs).map((d) => path.join(programs, d, "poe2c.exe")).find((f) => existsSync(f));
  check(!!exe, `installed under %LocalAppData%\\Programs (${exe})`);
  await sleep(5000);
  if (mainProcesses().length === 0) {
    say("The silent installer did not start the app; starting it");
    spawn(exe, [], { detached: true, stdio: "ignore" }).unref();
  }
  const first = await waitFor(`start of ${oldVersion}`, () => events().find((e) => e.event === "start" && e.version === oldVersion), 90_000);
  check(!!first, `${oldVersion} started`);
  const start0 = events().find((e) => e.event === "start" && e.version === oldVersion);
  say(`userData as the installed app reports it: ${start0?.userData}`);
  say(`Folders with logs: ${[...new Set(events().map((e) => e.dir))].join(", ")}`);

  say(`Waiting for ${oldVersion} to update itself to ${newVersion} (about two minutes: download, then a minute of quiet)`);
  const updated = await waitFor(`start of ${newVersion}`, () => events().find((e) => e.event === "start" && e.version === newVersion), 8 * 60_000);
  check(!!updated, `${newVersion} started by itself after the update`);
  await sleep(15_000);

  const ev = events();
  const names = ev.map((e) => e.event);
  for (const name of ["updateAvailable", "updateDownloaded", "updateQuiet", "updateInstall", "sessionSave", "quit"]) check(names.includes(name), `log has ${name}`);
  const startNew = ev.find((e) => e.event === "start" && e.version === newVersion);
  const dir = startNew?.dir;
  const noted = ev.filter((e) => e.event === "updated");
  check(noted.length === 1 && noted[0].from === oldVersion && noted[0].to === newVersion, `"updated" logged once, from ${oldVersion} to ${newVersion} (${JSON.stringify(noted.map((n) => [n.from, n.to]))})`);
  check(noted.every((e) => e.to === newVersion), "nothing was logged as an update on the first install");
  const readyNew = ev.filter((e) => e.event === "ready" && e.t > (startNew?.t ?? "")).pop();
  check(readyNew?.hotkey === "F8", `new version read the planted settings (hotkey ${readyNew?.hotkey})`);
  check(readyNew?.threads === 1, `new version read the planted history (${readyNew?.threads} thread)`);
  for (const [name, hash] of Object.entries(hashes)) check(!!dir && sha(path.join(dir, name)) === hash, `${name} unchanged byte for byte in ${dir}`);
  const procs = mainProcesses();
  check(procs.length === 1, `exactly one app process runs: ${procs.join("; ")}`);
  check(procs.length === 1 && procs[0].includes(path.dirname(exe)), "and it is the installed app");

  say("Starting a second copy");
  const before = events().filter((e) => e.event === "secondStart").length;
  const second = spawn(exe, [], { stdio: "ignore" });
  const exited = await new Promise((resolve) => {
    second.on("exit", (code) => resolve(`exit ${code}`));
    setTimeout(() => resolve("still running"), 30_000);
  });
  check(exited.startsWith("exit"), `the second start ends by itself (${exited})`);
  await sleep(3000);
  check(mainProcesses().length === 1, "still exactly one app process");
  check(events().filter((e) => e.event === "secondStart").length === before + 1, "the running copy logged secondStart (it opens its panel)");
} catch (err) {
  check(false, `the test itself failed: ${err?.stack ?? err}`);
} finally {
  say(`Feed requests: ${requests.join(" | ")}`);
  for (const dir of candidates) if (existsSync(path.join(dir, "logs"))) cpSync(path.join(dir, "logs"), path.join(outDir, `logs-${path.basename(dir)}`), { recursive: true });
  writeFileSync(path.join(outDir, "report.txt"), report.join("\n"));
  spawnSync("taskkill", ["/F", "/IM", "poe2c.exe"]);
  server.close();
}
process.exit(failures.length ? 1 : 0);
