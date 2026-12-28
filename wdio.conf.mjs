import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { snapshot } from './tests/tauri/webview.mjs';
import { createFilerFixture } from './tests/tauri/files-fixture.mjs';
import { createImageFixture } from './tests/tauri/image-fixture.mjs';

const projectRoot = resolve(import.meta.dirname);
const artifactRoot = join(projectRoot, 'artifacts', 'tauri');
const fixture = join(projectRoot, 'tests', 'fixtures', 'documents', 'plantuml.md');
const runRoot = process.env.CERUDEW_E2E_RUN_ROOT ?? mkdtempSync(join(tmpdir(), 'cerudew-e2e-'));
process.env.CERUDEW_E2E_RUN_ROOT = runRoot;
const memoPhase = process.env.CERUDEW_E2E_MEMO_PHASE;
const portable = process.env.CERUDEW_E2E_PORTABLE_EXPORT === '1';
const presenter = process.env.CERUDEW_E2E_PRESENTER === '1';
const grids = process.env.CERUDEW_E2E_GRIDS === '1';
const filePerf = process.env.CERUDEW_E2E_FILES === 'perf';
const fileRestore = process.env.CERUDEW_E2E_FILES === 'verify';
const files = filePerf || fileRestore || process.env.CERUDEW_E2E_FILES === '1';
const images = process.env.CERUDEW_E2E_IMAGES;
const phase = grids ? 'grids' : images ? 'images' : filePerf ? 'files-perf' : fileRestore ? 'files-restore' : files ? 'files' : presenter ? 'presenter' : portable ? 'portable' : memoPhase;
const outputDir = join(artifactRoot, '_service', basename(runRoot), ...(phase ? [phase] : []));
const profilePrefix = grids ? 'grids-' : images ? 'images-' : files ? 'files-' : presenter ? 'presenter-' : portable ? 'portable-' : memoPhase ? 'memo-' : '';
const workspaceDir = join(runRoot, memoPhase ? 'workspace' : profilePrefix + 'workspace');
mkdirSync(workspaceDir, { recursive: true });
const appConfigDir = join(runRoot, profilePrefix + 'app-config');
const webviewDataDir = join(runRoot, profilePrefix + 'webview2');
mkdirSync(appConfigDir, { recursive: true });
mkdirSync(webviewDataDir, { recursive: true });
const documentPath = join(workspaceDir, 'document.md');
if (images && !existsSync(documentPath)) {
  createImageFixture(workspaceDir, appConfigDir);
} else if (grids && !existsSync(documentPath)) {
  writeFileSync(documentPath, [
    '<!-- c calc:excel -->', '', '# 見積り', '', '<!-- c table_name:"明細" -->',
    '| 項目 | 単価 | 数量 | 合計 |', '| --- | ---: | ---: | ---: |',
    "| CAN通信 | 100<!-- c ='[単価.md]価格表'!B2 --> | 2 | 200<!-- c =B2*C2 --> |",
    '| USB-PD | 120 | 3 | 360<!-- c =B3*C3 --> |', '', '備考', '',
    '<!-- c table_name:"集計" -->', '| 税抜 | 税込 |', '| --- | --- |',
    '| 560<!-- c =SUM(明細!D2:D3) --> | 616<!-- c =A2*1.1 --> |', '',
  ].join('\r\n'));
  writeFileSync(join(workspaceDir, '単価.md'), '<!-- c table_name:"価格表" -->\n| 製品 | 価格 |\n| - | - |\n| CAN通信 | 100 |\n');
  writeFileSync(join(workspaceDir, '報告.md'), '<!-- c table_name:"報告" -->\r\n| A | B |\r\n| - | - |\r\n| 560<!-- c =\x27[document.md]集計\x27!A2 --> | 200<!-- c =\x27[document.md]明細\x27!D2 --> |');
  writeFileSync(join(workspaceDir, '転記.md'), '| 合計 |\n| - |\n| 200<!-- c =\x27[報告.md]報告\x27!B2 --> |');
  writeFileSync(join(workspaceDir, '無名.md'), '| ID | 単価 |\n| --- | --- |\n| test | 777 |');
  const state = join(appConfigDir, "state");
  mkdirSync(state, { recursive: true });
  writeFileSync(join(workspaceDir, "料金.md"), '<!-- c table_name:"料金" -->\n| Name | Price |\n| - | - |\n| First | 123 |\n| Second | 456 |\n');
  writeFileSync(join(state, "recent-files.json"), JSON.stringify([{ fileName: "料金.md", filePath: join(workspaceDir, "料金.md") }]));
  writeFileSync(join(runRoot, 'private.md'), '| Outside |\n| --- |\n| NO |');
} else if (files && !existsSync(documentPath)) {
  createFilerFixture(workspaceDir, appConfigDir);
} else if (presenter && !existsSync(documentPath)) {
  writeFileSync(documentPath, [
    '<!-- cerudew page(size:16:9 margin:14mm) -->', '<!-- Private cue A -->', '# Opening',
    '<!-- --- -->', '# Detail', '<!-- Private cue B -->',
    '<!-- --- -->', '# Conclusion',
    '<!-- cerudew dummy_movie:true width:60mm -->',
  ].join('\n\n'));
} else if (portable && !existsSync(documentPath)) {
  writeFileSync(join(runRoot, '別紙.txt'), 'export attachment content');
  writeFileSync(join(workspaceDir, 'sample.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64',
  ));
  writeFileSync(join(workspaceDir, 'triangle.obj'), [
    'mtllib surface.mtl', 'v 0 0 0', 'v 1 0 0', 'v 0 1 0',
    'vt 0 0', 'vt 1 0', 'vt 0 1', 'usemtl copper', 'f 1/1 2/2 3/3',
  ].join('\n'));
  writeFileSync(join(workspaceDir, 'surface.mtl'), 'newmtl copper\nKd 1 0.4 0.2\nmap_Kd sample.png\n');
  writeFileSync(documentPath, [
    '# Export', 'Sheet {{page}} of {{total}} on {{date}}', '![icon](sample.png)', '[資料](../別紙.txt)', '![triangle](triangle.obj)',
    '![missing](missing.png)', '```mermaid\ngraph LR\nA-->B\n```',
    '```plantuml\n@startuml\nAlice -> Bob: test\n@enduml\n```',
  ].join('\n\n'));
} else if (!existsSync(documentPath)) {
  copyFileSync(fixture, documentPath);
}
const appArgs = memoPhase ? [] : [documentPath];
const binary = resolve(process.env.CERUDEW_E2E_APP_BINARY ?? join(projectRoot, 'target', 'debug', process.platform === 'win32' ? 'cerudew.exe' : 'cerudew'));
let startedWorkers = 0;

function safeName(name) {
  return name.replace(/[^a-z0-9-_]+/giu, '-').replace(/^-+|-+$/gu, '').slice(0, 90) || 'unnamed';
}

function readServiceLogs() {
  const entries = existsSync(outputDir) ? readdirSync(outputDir, { recursive: true, withFileTypes: true }) : [];
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.log'))
    .flatMap((entry) => {
      try {
        return readFileSync(join(entry.parentPath, entry.name), 'utf8').split(/\r?\n/u);
      } catch {
        return [];
      }
    });
}

// Match a forwarded record, not a copy quoted inside another WebDriver log.
const frontendLog = /^\S+ \S+ tauri-service:\S+ \[Tauri:Frontend(?::[^\]]+)?\]\s+(.*)$/u;

async function writeFailureArtifact(test, error) {
  const folder = join(artifactRoot, safeName(test.fullTitle || test.title));
  mkdirSync(folder, { recursive: true });
  const state = await snapshot().catch((reason) => ({ diagnosticError: String(reason) }));
  let frontendLogs = [];
  try {
    frontendLogs = await browser.getLogs('browser');
  } catch {
    // The service's forwarded console log remains available in its log files.
  }
  const serviceLogs = readServiceLogs();
  const frontendLogLines = serviceLogs.filter(line => frontendLog.test(line));
  const backendLogLines = serviceLogs.filter((line) => /\[Tauri:Backend(?::[^\]]+)?\]/u.test(line));
  const lastIpcLine = [...serviceLogs].reverse().find((line) => line.includes('[cerudew:ipc]'));
  const lastIpcCommand = lastIpcLine?.match(/command=([a-z_]+)|"command":"([a-z_]+)"/u)?.slice(1).find(Boolean) ?? null;
  const backendErrors = backendLogLines.filter((line) => line.includes('[cerudew:ipc] error'));
  const frontendErrorCount = frontendLogs.filter((entry) => entry.level === 'SEVERE').length
    + frontendLogLines.filter((line) => /\b(?:ERROR|Uncaught|Unhandled)\b|\[cerudew:ipc\] error/iu.test(line)).length;
  await browser.saveScreenshot(join(folder, 'screenshot.png')).catch(() => undefined);
  writeFileSync(join(folder, 'dom.html'), await browser.getPageSource().catch(() => ''), 'utf8');
  writeFileSync(join(folder, 'state.json'), JSON.stringify({ ...state, lastIpcCommand, backendErrors }, null, 2), 'utf8');
  writeFileSync(join(folder, 'frontend.log'), [...frontendLogLines, ...frontendLogs.map((entry) => JSON.stringify(entry))].join('\n'), 'utf8');
  writeFileSync(join(folder, 'backend.log'), backendLogLines.join('\n'), 'utf8');
  writeFileSync(join(folder, 'test-result.json'), JSON.stringify({
    test: test.fullTitle || test.title,
    error: error?.message ?? 'unknown failure',
    sessionId: state?.sessionId ?? null,
    documentRevision: state?.documentRevision ?? null,
    previewRevision: state?.previewRevision ?? null,
    lastOperationId: state?.lastOperationId ?? null,
    lastOperationRevision: state?.lastOperationRevision ?? null,
    lastIpcCommand,
    dirty: state?.dirty ?? null,
    pendingJobs: state?.pendingJobs ?? null,
    activeDocument: state?.activeDocument ?? null,
    frontendErrorCount,
    backendErrors,
  }, null, 2), 'utf8');
  if (!memoPhase && existsSync(documentPath)) {
    copyFileSync(documentPath, join(folder, 'document.md'));
  }
}

export const config = {
  runner: 'local',
  specs: phase ? [`./tests/tauri/${memoPhase ? 'memo' : phase}.e2e.mjs`] : ['./tests/tauri/*.e2e.mjs'],
  exclude: phase ? [] : ['./tests/tauri/memo.e2e.mjs', './tests/tauri/portable.e2e.mjs', './tests/tauri/presenter.e2e.mjs',
    './tests/tauri/grids.e2e.mjs', './tests/tauri/files.e2e.mjs', './tests/tauri/files-restore.e2e.mjs', './tests/tauri/files-perf.e2e.mjs', './tests/tauri/images.e2e.mjs'],
  suites: { smoke: ['./tests/tauri/critical-path.e2e.mjs'] },
  maxInstances: 1,
  logLevel: 'info',
  outputDir,
  waitforTimeout: 20_000,
  connectionRetryTimeout: 90_000,
  connectionRetryCount: 0,
  framework: 'mocha',
  mochaOpts: { timeout: filePerf ? 1_800_000 : 120_000 },
  reporters: ['spec'],
  services: [['@wdio/tauri-service', {
    appBinaryPath: binary,
    appArgs,
    env: {
      CERUDEW_E2E_DATA_DIR: appConfigDir,
      WEBVIEW2_USER_DATA_FOLDER: webviewDataDir,
      ...(phase ? { CERUDEW_E2E_KEEP_WINDOW_HIDDEN: '1' } : {}),
      ...(grids || (files && !filePerf && !fileRestore) || memoPhase === 'verify'
        || (images === '1' && process.env.CERUDEW_E2E_IMAGE_REUSE === '1') ? { CERUDEW_E2E_TRAY_EDITOR: '1' } : {}),
      ...(portable ? { CERUDEW_E2E_PORTABLE_EXPORT: '1' } : {}),
    },
    driverProvider: 'embedded',
    autoDownloadEdgeDriver: true,
    captureBackendLogs: true,
    captureFrontendLogs: true,
    backendLogLevel: 'debug',
    frontendLogLevel: 'debug',
    startTimeout: 90_000,
  }]],
  capabilities: [{
    browserName: 'tauri',
    'tauri:options': { application: binary, args: appArgs },
  }],
  onWorkerStart() {
    startedWorkers += 1;
  },
  async before(_capabilities, _specs, browser) {
    // Select the current WebView explicitly. The embedded service otherwise
    // probes window focus via /wdio/eval before every element lookup.
    if (process.platform === 'win32') {
      await browser.switchToWindow(await browser.getWindowHandle());
    }
  },
  async afterTest(test, _context, { error }) {
    if (error) {
      await writeFailureArtifact(test, error);
    }
  },
  onComplete(exitCode) {
    if (startedWorkers === 0) {
      throw new Error('Tauri E2E ran zero WebdriverIO workers');
    }
    // A WebView2 message can reach both the driver and the Tauri IPC decoder.
    // The WebDriver assertion may pass even when the decoder rejected it.
    const frontend = readServiceLogs().map(line => frontendLog.exec(line)?.[1]).filter(Boolean);
    const rejected = frontend.filter(message => message.startsWith('JSON error:'));
    if (rejected.length || (!exitCode && !frontend.length)) {
      const issue = rejected.length
        ? `Tauri JSON decoding errors: ${rejected.length}`
        : 'No Tauri frontend logs were captured';
      const message = `${issue}. See ${outputDir}`;
      console.error(message);
      throw new Error(message);
    }
  },
};
