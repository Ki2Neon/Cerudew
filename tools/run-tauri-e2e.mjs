import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";

const targetDir = resolve("target", "e2e");
const binary = resolve(targetDir, "debug", process.platform === "win32" ? "cerudew.exe" : "cerudew");
const environment = { ...process.env, VITE_CERUDEW_E2E: "1", CARGO_TARGET_DIR: targetDir };

// Commands are fixed here. All workspace paths are passed through the environment.
function run(command, env = process.env) {
  const result = spawnSync(command, { env, shell: true, stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

// Build only after this invocation has prepared WASM and the shared host sidecar.
export function buildTauriE2e() {
  const build = "pnpm exec tauri build --debug --no-bundle --features e2e --config src-tauri/tauri.e2e.conf.json";
  if (run(build, environment) !== 0) throw new Error("Tauri E2E build failed");
}

// A second worktree can already be serving WebDriver on the default port.
// Keep the session and the captured Tauri logs on the same app instance.
async function selectDriverPort() {
  if (process.env.TAURI_WEBDRIVER_PORT) return process.env.TAURI_WEBDRIVER_PORT;
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return String(port);
}

// Each suite starts with its own temporary workspace, even when sharing the binary.
export async function runTauriE2e(args) {
  const smoke = args.includes("--smoke");
  const perf = args.includes("--perf");
  const memoOnly = args.includes("--memo");
  const portableOnly = args.includes("--portable");
  const presenterOnly = args.includes("--presenter");
  const filePerf = args.includes("--files-perf");
  const gridsOnly = args.includes("--grids");
  const filesOnly = filePerf || args.includes("--files");
  const imagesOnly = args.includes("--images");
  const runStandard = !memoOnly && !portableOnly && !presenterOnly && !filesOnly && !imagesOnly && !gridsOnly;
  const runAll = runStandard && !smoke && !perf;
  const wdio = "pnpm exec wdio run wdio.conf.mjs";
  const driverPort = await selectDriverPort();
  const runRoot = mkdtempSync(join(tmpdir(), "cerudew-e2e-"));
  const testEnvironment = {
    ...process.env,
    TAURI_WEBDRIVER_PORT: driverPort,
    CERUDEW_E2E_APP_BINARY: binary,
    CERUDEW_E2E_RUN_ROOT: runRoot,
  };

  function runMemoWorkflow() {
    const stateDirectory = join(runRoot, "memo-app-config", "state");
    const memoDirectory = join(runRoot, "memos");
    mkdirSync(stateDirectory, { recursive: true });
    mkdirSync(memoDirectory);
    writeFileSync(join(stateDirectory, "editor-preferences.json"), JSON.stringify({
      appFontId: "Aptos",
      editFontId: "Iosevka Term",
      editFontSizePx: 15,
      multiCursorModifier: "alt",
      showLineNumbers: false,
      startupEditMode: "blank",
      windowsStartupTrayResidentEnabled: false,
      memoDirectory,
    }));

    const configured = run(wdio, { ...testEnvironment, CERUDEW_E2E_MEMO_PHASE: "configure" });
    if (configured !== 0) return configured;
    const verified = run(wdio, { ...testEnvironment, CERUDEW_E2E_MEMO_PHASE: "verify" });
    if (verified !== 0) return verified;
    return run(wdio, { ...testEnvironment, CERUDEW_E2E_MEMO_PHASE: "cleanup" });
  }

  let status = 1;
  try {
    const suite = perf ? "pnpm exec wdio run tests/perf/wdio.perf.conf.mjs" : smoke ? wdio + " --suite smoke" : wdio;
    const standardStatus = runStandard ? run(suite, testEnvironment) : 0;
    const memoStatus = runAll || memoOnly ? runMemoWorkflow() : 0;
    const portableStatus = runAll || portableOnly
      ? run(wdio, {
          ...testEnvironment, CERUDEW_E2E_PORTABLE_EXPORT: "1",
        })
      : 0;
    const presenterStatus = runAll || presenterOnly
      ? run(wdio, {
          ...testEnvironment, CERUDEW_E2E_PRESENTER: "1",
        })
      : 0;
    const gridsStatus = runAll || gridsOnly
      ? run(wdio, { ...testEnvironment, CERUDEW_E2E_GRIDS: "1" }) : 0;
    const filesStatus = runAll || filesOnly
      ? run(wdio, { ...testEnvironment, CERUDEW_E2E_FILES: filePerf ? "perf" : "1" })
      : 0;
    const restoreStatus = (runAll || filesOnly) && !filePerf && !filesStatus
      ? run(wdio, { ...testEnvironment, CERUDEW_E2E_FILES: "verify" })
      : 0;
    const imagesStatus = runAll || imagesOnly ? run(wdio, { ...testEnvironment, CERUDEW_E2E_IMAGES: "1" }) : 0;
    const imagesRestore = (runAll || imagesOnly) && !imagesStatus
      ? run(wdio, { ...testEnvironment, CERUDEW_E2E_IMAGES: "verify" }) : 0;
    status = standardStatus || memoStatus || portableStatus || presenterStatus || gridsStatus || filesStatus || restoreStatus || imagesStatus || imagesRestore;
  } finally {
    const realTmp = realpathSync(tmpdir());
    const realRunRoot = realpathSync(runRoot);
    if (!basename(realRunRoot).startsWith("cerudew-e2e-") || !realRunRoot.startsWith(`${realTmp}${sep}`)) {
      throw new Error(`Refusing E2E workspace cleanup outside temporary directory: ${realRunRoot}`);
    }
    const cleanupDeadline = Date.now() + 60_000;
    while (existsSync(realRunRoot)) {
      try {
        rmSync(realRunRoot, { recursive: true, force: false });
      } catch (error) {
        if (!new Set(["EPERM", "EBUSY", "ENOTEMPTY", "EACCES"]).has(error?.code) || Date.now() >= cleanupDeadline) {
          throw new Error(`E2E workspace cleanup failed: ${realRunRoot}`, { cause: error });
        }
        // WebView2 may release its user-data files after the WebDriver process exits.
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
      }
    }
    if (existsSync(realRunRoot)) throw new Error(`E2E workspace cleanup failed: ${realRunRoot}`);
  }
  if (status !== 0) throw new Error(`WebdriverIO exited with code ${status}`);
}

if (import.meta.main ?? (process.argv[1] === import.meta.filename)) {
  for (const name of ["build:mcp-sidecar", "build:wasm", "typecheck", "check:licenses"]) {
    if (run("pnpm run " + name) !== 0) process.exit(1);
  }
  buildTauriE2e();
  await runTauriE2e(process.argv.slice(2));
}
