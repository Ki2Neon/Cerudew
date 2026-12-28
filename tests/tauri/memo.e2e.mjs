import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { invokeTauri, snapshot } from './webview.mjs';

const runRoot = process.env.CERUDEW_E2E_RUN_ROOT;
const memoDirectory = join(runRoot, 'memos');
const menuSelector = '[role="dialog"][aria-label="メニュー"]';
const editorSelector = '[aria-label="Markdown エディター"]';
const phase = process.env.CERUDEW_E2E_MEMO_PHASE;
const body = 'UniqueBodyNeedle';

async function waitForAppState(command, message, condition) {
  let state = null;
  try {
    await browser.waitUntil(async () => {
      state = await invokeTauri(command);
      return condition(state);
    }, { timeout: 20_000, interval: 100, timeoutMsg: message });
  } catch (error) {
    throw new Error(message + ': ' + JSON.stringify(state), { cause: error });
  }
  return state;
}

function memoNames(directory = memoDirectory) {
  return readdirSync(directory).filter((name) => name.endsWith('.md'));
}

async function openMenu() {
  await browser.execute(() => window.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'b', ctrlKey: true, shiftKey: true, cancelable: true,
  })));
  const menu = await $(menuSelector);
  await menu.waitForDisplayed();
  return menu;
}

async function closeMenu() {
  await browser.execute(() => window.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', cancelable: true,
  })));
  await $(menuSelector).waitForDisplayed({ reverse: true });
}

async function replaceEditorContent(content) {
  assert.equal(await browser.execute((selector, value) => {
    const editor = document.querySelector(selector);
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand('insertText', false, value);
  }, editorSelector, content), true);
}

async function pasteImage(image, fileName) {
  const pasted = await browser.execute((selector, bytes, name) => {
    const editor = document.querySelector(selector);
    editor.focus();
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([new Uint8Array(bytes)], name, { type: 'image/png' }));
    return !editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, editorSelector, [...image], fileName);
  assert.equal(pasted, true);
}

async function clickMenuButton(text, scope = menuSelector) {
  assert.equal(await browser.execute((selector, label) => {
    const buttons = Array.from(document.querySelector(selector).querySelectorAll('button'));
    const button = buttons.find(candidate => (candidate.querySelector(':scope > span') ?? candidate).textContent.trim() === label);
    if (!button) return false;
    button.click();
    return true;
  }, scope, text), true);
}

const library = '.template-dialog[open]';

async function libraryClick(selector) {
  await $(library + ' ' + selector).waitForDisplayed();
  await browser.execute(target => document.querySelector(target).click(), library + ' ' + selector);
}

async function openByShortcut(key, tab) {
  await browser.execute(letter => {
    for (const key of ['F2', letter]) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }
  }, key);
  await $(`[data-library-tab="${tab}"][aria-pressed="true"]`).waitForDisplayed();
}

async function selectMemo(filePath, expected) {
  await waitForMemoResult(filePath);
  await browser.execute(path => {
    const entry = Array.from(document.querySelectorAll('.library-files li button')).find(item => item.title === path);
    entry.focus();
    entry.click();
  }, filePath);
  await browser.waitUntil(() => browser.execute(text =>
    document.querySelector('.library-files .template-sheet')?.textContent.includes(text), expected),
  { timeoutMsg: 'The selected memo did not render' });
  assert.equal(await $('.library-file-actions button:first-child').getText(), '保存先フォルダーを開く');
}

async function changeFileLimit(next) {
  await browser.waitUntil(() => browser.execute(() =>
    document.querySelector('input[aria-label="ファイル履歴の保存件数"]')?.disabled === false),
  { timeoutMsg: 'File history settings did not load' });
  await browser.execute(value => {
    const field = document.querySelector('input[aria-label="ファイル履歴の保存件数"]');
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, String(value));
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }, next);
  // A hidden WebView2 does not have OS focus. Deliver the same bubbling
  // focusout that React receives on Tab, after the input event has completed.
  await browser.execute(() => {
    const field = document.querySelector('input[aria-label="ファイル履歴の保存件数"]');
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await waitForAppState('get_recent_file_limit', 'History limit was not persisted', limit => limit.value === next);
}

async function changeIconSize(label, previous, next, type = 'range') {
  const selector = `input[type="${type}"][aria-label="${label}"]`;
  assert.equal(await browser.execute((target, value) => {
    const input = document.querySelector(target);
    if (!input || input.disabled) return null;
    const before = input.valueAsNumber;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return before;
  }, selector, next), previous, 'Unexpected initial icon size for ' + label);
  if (type === 'number') {
    await browser.execute(target => document.querySelector(target)
      .dispatchEvent(new FocusEvent('focusout', { bubbles: true })), selector);
  }
}

async function waitForIconSizes(toolbarPx, sidebarPx, checkPreview = false) {
  await browser.waitUntil(() => browser.execute((toolbar, sidebar, preview) => {
    const matches = (selector, size) => {
      const icons = [...document.querySelectorAll(selector)];
      return icons.length > 0 && icons.every(icon => {
        const { width, height } = icon.getBoundingClientRect();
        return width === size && height === size;
      });
    };
    return matches('.cerudew-tools__menu svg', toolbar) && matches('.fw-rail .fw-icon', sidebar)
      && document.querySelector('.fw-rail')?.getBoundingClientRect().width === sidebar + 19
      && [...document.querySelectorAll('.fw-rail button')].every(button => button.getBoundingClientRect().width === sidebar + 11)
      && (!preview || matches('.icon-size-control__preview[data-icons="rail"] .fw-icon', sidebar));
  }, toolbarPx, sidebarPx, checkPreview), {
    timeoutMsg: `Expected toolbar icons at ${toolbarPx}px and sidebar icons at ${sidebarPx}px with constant padding`,
  });
}

async function searchMemos(query) {
  assert.equal(await browser.execute((value) => {
    const field = document.querySelector('input[aria-label="メモのファイル名と本文を検索"]');
    if (!(field instanceof HTMLInputElement)) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
    return field.dispatchEvent(new Event('input', { bubbles: true }));
  }, query), true);
}

async function waitForMemoResult(filePath) {
  await browser.waitUntil(async () => browser.execute((path, name) => {
    const entries = Array.from(document.querySelectorAll('ul[aria-label="保存したメモ一覧"] button'));
    return entries.some((button) => button.title === path && button.querySelector('.template-name')?.textContent.trim() === name);
  }, filePath, basename(filePath)), { timeoutMsg: 'The saved memo was not in the results: ' + filePath });
}

async function waitForCounts(path, expected) {
  await browser.waitUntil(() => browser.execute((file, counts) => {
    const row = [...document.querySelectorAll('.library-files li button')].find(item => item.title === file);
    const icons = [...(row?.querySelectorAll('.library-count') ?? [])];
    return icons.length === Object.keys(counts).length &&
      icons.every(item => item.querySelector('svg') && item.getAttribute('aria-label') &&
        Number(item.textContent) === counts[item.dataset.kind]);
  }, path, expected), { timeoutMsg: 'Missing or incorrect recursive library counts for ' + path });
}

async function waitForSavedMemo(path, content) {
  const state = await waitForAppState('get_e2e_debug_snapshot', 'Expected memo was not saved: ' + path, (current) =>
    current.activeDocument === path
    && current.dirty === false
    && existsSync(path)
    && readFileSync(path, 'utf8').replace(/\r\n/gu, '\n') === content,
  );
  assert.deepEqual(memoNames(dirname(path)), [basename(path)]);
  return state;
}

// Two launches race to record their files while the original process is open.
// Share Cerudew state but give each WebView its own profile and driver port.
async function openInOtherInstances(appConfigDir) {
  const paths = [join(runRoot, 'other-a.md'), join(runRoot, 'other-b.md')];
  const peers = [];
  try {
    for (const path of paths) {
      writeFileSync(path, '# Other instance ' + basename(path));
      const peer = spawn(process.env.CERUDEW_E2E_APP_BINARY, [path], {
        windowsHide: true, stdio: 'ignore',
        env: {
          ...process.env, CERUDEW_E2E_DATA_DIR: appConfigDir, CERUDEW_E2E_KEEP_WINDOW_HIDDEN: '1',
          WEBVIEW2_USER_DATA_FOLDER: path + '-webview2', TAURI_WEBDRIVER_PORT: '0',
        },
      });
      peers.push({ peer, exited: once(peer, 'exit') });
    }
    const history = await waitForAppState('get_recent_files', 'Missing concurrent launch documents',
      files => Array.isArray(files) && paths.every(path => files.some(file => file.filePath === path)));
    // Either process can finish first. A later open or rename must preserve that order.
    const recorded = history.slice(0, 2).map(file => file.filePath);
    assert.deepEqual([...recorded].sort(), paths);
    return recorded;
  } finally {
    for (const { peer } of peers) peer.kill();
    await Promise.all(peers.map(({ exited }) => exited));
  }
}

describe('real Tauri memo workflow', () => {
  if (phase === 'configure') {
    it('starts in untitled with legacy preferences and persists the memo startup setting', async () => {
      await $(editorSelector).waitForDisplayed();
      const startup = await waitForAppState('get_e2e_debug_snapshot', 'Untitled session did not start', (state) =>
        typeof state.sessionId === 'string' && state.activeDocument === null,
      );
      assert.equal(startup.windowVisible, false);
      assert.deepEqual(memoNames(), []);

      const menu = await openMenu();
      await clickMenuButton('設定');
      const limit = await menu.$('input[aria-label="ファイル履歴の保存件数"]');
      await browser.waitUntil(async () => await limit.getValue() === '100', { timeoutMsg: 'Expected default history limit 100' });
      await changeFileLimit(12);
      assert.equal(await menu.$('select[aria-label="サジェストの確定キー"]').getValue(), 'enter');
      assert.equal((await invokeTauri('get_editor_preferences')).defaultTableCalc, 'excel');
      assert.equal(await browser.execute(() => {
        const toggle = document.querySelector('input[aria-label="新しい表の関数方式"]');
        if (!toggle || toggle.checked) return false;
        toggle.click();
        return true;
      }), true);
      await waitForAppState('get_editor_preferences', 'Default table calculation mode was not saved', preferences =>
        preferences.defaultTableCalc === 'google');
      assert.equal(await browser.execute(() => {
        const toggle = document.querySelector('input[aria-label="Markdownの装飾を表示"]');
        if (!toggle?.checked) return false;
        toggle.click();
        return true;
      }), true);
      await waitForAppState('get_editor_preferences', 'Toolbar setting was not saved', preferences =>
        preferences.showMarkdownToolbar === false);
      await waitForIconSizes(18, 21, true);
      await changeIconSize('ツールバーのアイコンサイズ', 18, 27);
      await waitForIconSizes(27, 21, true);
      await changeIconSize('サイドバーのアイコンサイズ', 21, 12);
      await waitForIconSizes(27, 12, true);
      await clickMenuButton('既定に戻す', '.icon-size-control:has([data-icons="rail"])');
      await waitForIconSizes(27, 21, true);
      await changeIconSize('サイドバーのアイコンサイズ (px)', 21, 40, 'number');
      await waitForIconSizes(27, 40, true);
      await waitForAppState('get_editor_preferences', 'Icon sizes were not saved', preferences =>
        preferences.toolbarIconSizePx === 27 && preferences.sidebarIconSizePx === 40);
      const startupDocument = await menu.$('select[aria-label="起動時の文書"]');
      assert.equal(await startupDocument.getValue(), 'untitled');
      assert.equal(await menu.$('input[aria-label="メモ保存先"]').getValue(), memoDirectory);
      // The embedded driver does not send a change event when it clicks an option.
      assert.equal(await browser.execute(() => {
        const select = document.querySelector('select[aria-label="起動時の文書"]');
        if (!(select instanceof HTMLSelectElement)) return false;
        select.value = 'memo';
        return select.dispatchEvent(new Event('change', { bubbles: true }));
      }), true);

      await waitForAppState('get_editor_preferences', 'Startup mode was not saved', (preferences) =>
        preferences.startupDocumentMode === 'memo' && preferences.memoDirectory === memoDirectory,
      );
      assert.deepEqual(memoNames(), []);
    });
  } else if (phase === 'verify') {
    it('restarts in a new memo, saves heading changes, finds it by name or body and reopens it', async () => {
      await browser.waitUntil(async () => (await browser.getWindowHandles()).includes('main'));
      await browser.switchToWindow('main');
      await $(editorSelector).waitForDisplayed();
      const startup = await waitForAppState('get_e2e_debug_snapshot', 'Startup memo was not created', (state) =>
        typeof state.sessionId === 'string' && typeof state.activeDocument === 'string',
      );
      assert.equal(startup.windowVisible, false);
      assert.equal(startup.appConfigDir, join(runRoot, 'memo-app-config'));
      assert.equal((await invokeTauri('get_recent_file_limit')).value, 12);
      const preferences = await invokeTauri('get_editor_preferences');
      assert.equal(preferences.showMarkdownToolbar, false);
      assert.equal(preferences.defaultTableCalc, 'google');
      assert.equal(preferences.toolbarIconSizePx, 27);
      assert.equal(preferences.sidebarIconSizePx, 40);
      await waitForIconSizes(27, 40);
      assert.equal(await $('.cerudew-tools__markdown').isExisting(), false);
      const { fileName: suggested, filePath: timestampPath } = await invokeTauri('get_startup_memo');
      assert.equal(timestampPath, startup.activeDocument);
      const pane = await waitForAppState('get_e2e_debug_snapshot', 'Filer did not follow the reserved memo',
        state => state.fileWorkspaces.main?.focus?.name === suggested);
      assert.equal(pane.fileWorkspaces.main.roots[0].path, dirname(timestampPath));
      assert.equal(pane.fileWorkspaces.main.visible, false);
      assert.equal(timestampPath, join(memoDirectory, basename(suggested, '.md'), suggested));
      assert.deepEqual(await invokeTauri('search_saved_memos', { query: '' }), []);
      assert.match(suggested, /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.md$/u);
      assert.equal(readFileSync(timestampPath, 'utf8'), '');
      assert.deepEqual(await invokeTauri('get_recent_files'), []);
      await replaceEditorContent('　 ');
      const blank = await waitForAppState('get_e2e_debug_snapshot', 'No whitespace edit', s => s.dirty === true);
      assert.deepEqual(await invokeTauri('save_memo_document', { request: {
        sessionId: blank.sessionId, expectedRevision: blank.documentRevision, expectedDiskVersion: null,
        overwriteExpectedVersion: null, intent: 'save', editorLocked: false,
      } }), { status: 'deferred' });
      assert.equal(readFileSync(timestampPath, 'utf8'), '');
      assert.deepEqual(await invokeTauri('get_recent_files'), []);
      await browser.execute(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true })));
      await replaceEditorContent('first text');
      await waitForSavedMemo(timestampPath, 'first text');
      await replaceEditorContent('second text');
      await waitForSavedMemo(timestampPath, 'second text');
      assert.equal(await browser.execute(() =>
        document.querySelector('.fw-notification, .external-file-conflict-dialog')?.textContent ?? ''), '');
      // Genuine external changes must still reach the conflict handler while
      // an empty local edit is waiting for a decision.
      await replaceEditorContent('　 ');
      await waitForAppState('get_e2e_debug_snapshot', 'Clear before conflict was lost', s => s.dirty);
      writeFileSync(timestampPath, 'changed elsewhere');
      await $('.external-file-conflict-dialog[role="alertdialog"]').waitForDisplayed();
      await browser.execute(() => document.querySelector('.external-file-conflict-dialog__discard').click());
      await waitForSavedMemo(timestampPath, 'changed elsewhere');
      await browser.waitUntil(() => browser.execute(selector =>
        document.querySelector(selector)?.textContent.includes('changed elsewhere'), editorSelector), {
        timeoutMsg: 'The real external edit was not loaded',
      });
      await replaceEditorContent('　 ');
      await waitForAppState('get_e2e_debug_snapshot', 'Second clear did not reach the memo', s => s.dirty);
      writeFileSync(timestampPath, 'another external change');
      await $('.external-file-conflict-dialog[role="alertdialog"]').waitForDisplayed();
      await browser.execute(() => document.querySelector('.external-file-conflict-dialog__overwrite').click());
      await $('.external-file-conflict-dialog').waitForExist({ reverse: true });
      assert.equal(readFileSync(timestampPath, 'utf8'), 'another external change');
      const folder = join(memoDirectory, '最初の見出し');
      const firstPath = join(folder, '最初の見出し.md');
      await replaceEditorContent('# 最初の見出し\n\n' + body);
      await waitForSavedMemo(firstPath, '# 最初の見出し\n\n' + body);

      const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lGoAAAAASUVORK5CYII=', 'base64');
      const source = join(runRoot, 'logo.png');
      writeFileSync(source, image);
      const imported = await invokeTauri('import_markdown_asset_files', {
        markdownFilePath: firstPath, droppedFilePaths: [source],
      });
      assert.equal(imported[0]?.markdownText, '![](logo.png)', JSON.stringify(imported));
      // Reference the imported file through the same toolbar and revisioned
      // autosave as a user. No replacement backend or simulated disk IO.
      await browser.execute(() => document.querySelector('.cerudew-tools [data-panel="insert"]').click());
      await $('.cerudew-insert__menu').waitForDisplayed();
      await browser.execute(() => Array.from(document.querySelectorAll('.cerudew-insert__menu button'))
        .find(button => button.textContent === '画像').click());
      await $('.cerudew-insert__file input').waitForDisplayed();
      await browser.execute(() => {
        const set = (selector, value) => {
          const input = document.querySelector(selector);
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        set('.cerudew-insert__file input', 'logo.png');
        set('.cerudew-insert input[name="width"]', '40mm');
      });
      await browser.execute(() => document.querySelector('form.cerudew-insert').requestSubmit());
      await waitForSavedMemo(firstPath, '# 最初の見出し\n\n' + body + '\n\n<!-- cerudew width:40mm -->\n![](logo.png)');
      await pasteImage(image, 'paste.png');
      await browser.waitUntil(() => existsSync(join(folder, 'paste.png')) &&
        readFileSync(firstPath, 'utf8').includes('![](paste.png)'), { timeoutMsg: 'The pasted memo image was not saved locally' });
      assert.deepEqual(readFileSync(join(folder, 'paste.png')), image);
      const updatedFolder = join(memoDirectory, '改名後');
      const updatedPath = join(updatedFolder, '改名後.md');
      const updatedContent = '改名後\n======\n\n' + body + '\n\n' + imported[0].markdownText;
      await replaceEditorContent(updatedContent);
      await waitForSavedMemo(updatedPath, updatedContent);
      assert.equal(existsSync(folder), false);
      assert.equal(existsSync(dirname(timestampPath)), false);
      assert.deepEqual(readFileSync(join(updatedFolder, 'logo.png')), image);
      assert.deepEqual(readFileSync(join(updatedFolder, 'paste.png')), image);
      const nested = join(updatedFolder, 'nested');
      mkdirSync(nested);
      for (const file of ['movie.mp4', 'part.glb', 'notes.txt']) writeFileSync(join(nested, file), '');
      const counts = { markdown: 1, image: 2, video: 1, model: 1, other: 1 };
      assert.equal(existsSync(join(memoDirectory, 'logo.png')), false);
      await browser.waitUntil(async () => (await browser.getTitle()).includes('改名後'), {
        timeoutMsg: 'The renamed memo did not update the window title',
      });

      assert.equal(await browser.execute(() =>
        document.querySelector('.fw-notification, .external-file-conflict-dialog')?.textContent ?? ''), '');
      await openMenu();
      await clickMenuButton('新規作成');
      await $(menuSelector).waitForDisplayed({ reverse: true });
      await waitForAppState('get_e2e_debug_snapshot', 'Explicit New did not return to untitled', (state) =>
        typeof state.sessionId === 'string' && state.activeDocument === null,
      );
      assert.deepEqual(memoNames(updatedFolder), [basename(updatedPath)]);
      assert.deepEqual((await invokeTauri('get_recent_files')).map(item => item.filePath), [updatedPath]);

      const legacy = join(memoDirectory, '2001-02-03_04-05-06_Legacy.md');
      writeFileSync(legacy, '# Legacy\n\nold memo');
      await openMenu();
      assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('.menu-library .menu-section__actions button > span:first-of-type')].map(b => b.textContent)),
        ['履歴', 'メモ', 'テンプレート']);
      await clickMenuButton('メモ');
      await $(library).waitForDisplayed();
      assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('[data-library-tab]')].map(b => b.textContent)),
        ['履歴', 'メモ', 'テンプレート']);
      await waitForCounts(updatedPath, counts);
      await libraryClick('[data-library-tab="templates"]');
      await $('.template-dialog nav').waitForDisplayed();
      await libraryClick('[data-library-tab="recent"]');
      await waitForCounts(updatedPath, counts);
      await libraryClick('.library-close');
      await $(library).waitForExist({ reverse: true });
      await openMenu();
      await browser.execute(() => document.querySelector('.menu-library h2 button').click());
      await $('[data-library-tab="recent"][aria-pressed="true"]').waitForDisplayed();
      await libraryClick('[data-library-tab="memos"]');
      await selectMemo(legacy, 'old memo');
      await libraryClick('[data-preview-mode="a4"]');
      await $('.library-files .template-paper .preview-section__page-frame').waitForDisplayed();
      await libraryClick('[data-preview-mode="standard"]');
      await $('.library-files .template-sheet').waitForDisplayed();
      assert.equal((await snapshot()).activeDocument, null);
      // A document can disappear after previewing it. Only move the test fixture.
      renameSync(legacy, legacy + '.bak');
      try {
        await libraryClick('.library-file-actions button.primary');
        await $('.template-dialog > [role="alert"]').waitForDisplayed();
        assert.equal((await snapshot()).activeDocument, null);
      } finally {
        renameSync(legacy + '.bak', legacy);
      }
      const others = await openInOtherInstances(startup.appConfigDir);
      await browser.execute(() => document.querySelector('.library-files button[aria-pressed="true"]')
        .dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
      await $(library).waitForExist({ reverse: true });
      await waitForSavedMemo(legacy, '# Legacy\n\nold memo');
      writeFileSync(join(memoDirectory, 'shared.png'), image);
      await replaceEditorContent('# Revised\n\nold memo\n\n![](shared.png)');
      const revised = join(memoDirectory, 'Revised', 'Revised.md');
      const migrated = '# Revised\n\nold memo\n\n![](../shared.png)';
      await waitForSavedMemo(revised, migrated);
      await browser.waitUntil(() => browser.execute(selector =>
        document.querySelector(selector)?.textContent.includes('../shared.png'), editorSelector), {
        timeoutMsg: 'The editor kept the stale relative link after migrating the memo',
      });
      assert.deepEqual(readFileSync(join(memoDirectory, 'shared.png')), image);
      await openByShortcut('o', 'recent');
      const history = await invokeTauri('get_recent_files');
      assert.deepEqual(history.map(file => file.filePath), [revised, ...others, updatedPath]);
      await browser.waitUntil(() => browser.execute(path => {
        const row = [...document.querySelectorAll('.library-files li button')].find(item => item.title === path);
        row?.click();
        return !!row;
      }, others[0]), { timeoutMsg: 'History did not include the other process' });
      await browser.waitUntil(() => browser.execute(name =>
        document.querySelector('.library-files .template-sheet')?.textContent.includes(name), basename(others[0])),
      { timeoutMsg: 'Could not preview the document opened in the other process' });
      await libraryClick('.library-close');
      await $(library).waitForExist({ reverse: true });
      await replaceEditorContent('　 ');
      await waitForAppState('get_e2e_debug_snapshot', 'Waiting for clear before switching', s => s.dirty === true);
      await openByShortcut('m', 'memos');
      await selectMemo(updatedPath, body);
      // A failed open and cancelling the picker must both preserve the previous saved version.
      renameSync(updatedPath, updatedPath + '.bak');
      try {
        await libraryClick('.library-file-actions button.primary');
        await $('.template-dialog > [role="alert"]').waitForDisplayed();
        assert.equal((await snapshot()).activeDocument, revised);
      } finally {
        renameSync(updatedPath + '.bak', updatedPath);
      }
      await libraryClick('.library-close');
      await $(library).waitForExist({ reverse: true });
      assert.equal(readFileSync(revised, 'utf8').replace(/\r\n/gu, '\n'), migrated);
      assert.equal((await invokeTauri('get_recent_files'))[0].filePath, revised);
      await openByShortcut('m', 'memos');
      await $('.library-files input[type="search"]').waitForDisplayed();
      await searchMemos('no-such-memo');
      await $(library).$('p=一致するメモなし').waitForDisplayed();
      await searchMemos('改名後');
      await waitForMemoResult(updatedPath);
      await searchMemos('no-such-memo');
      await $(library).$('p=一致するメモなし').waitForDisplayed();
      await searchMemos(body.toLowerCase());
      await selectMemo(updatedPath, body);
      await browser.execute(() => document.querySelector('.library-files button[aria-pressed="true"]')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      await $(library).waitForExist({ reverse: true });
      await waitForSavedMemo(updatedPath, updatedContent);
      assert.equal(existsSync(dirname(revised)), false);
      assert.deepEqual((await invokeTauri('get_recent_files')).map(item => item.filePath), [updatedPath, ...others]);
      assert.deepEqual((await invokeTauri('search_saved_memos', { query: '' })).map(item => item.filePath), [updatedPath]);

      const menu = await openMenu();
      await clickMenuButton('設定');
      await waitForIconSizes(27, 40, true);
      await browser.execute(() => document.querySelector('.icon-size-control').scrollIntoView({ block: 'center' }));
      await browser.saveScreenshot(join(process.cwd(), 'artifacts', 'tauri', 'icon-sizes.png'));
      await changeFileLimit(1);
      assert.deepEqual((await invokeTauri('get_recent_files')).map(item => item.filePath), [updatedPath]);
      await changeFileLimit(150);
      assert.deepEqual((await invokeTauri('get_recent_files')).map(item => item.filePath), [updatedPath]);
      await clickMenuButton('既定に戻す', '.menu-section__field-stack:has(input[aria-label="メモ保存先"])');
      await waitForAppState('get_editor_preferences', 'Memo directory reset was not saved', (preferences) =>
        preferences.memoDirectory === null && preferences.toolbarIconSizePx === 27 && preferences.sidebarIconSizePx === 40,
      );
      const defaultDirectory = join(dirname(process.env.CERUDEW_E2E_APP_BINARY), 'memo');
      await browser.waitUntil(async () => (await menu.$('input[aria-label="メモ保存先"]').getValue()) === defaultDirectory, {
        timeoutMsg: 'The effective default memo directory was not displayed',
      });
      await closeMenu();

      await replaceEditorContent(body);
      await waitForSavedMemo(updatedPath, body);
      assert.deepEqual((await invokeTauri('get_recent_files')).map(item => item.filePath), [updatedPath]);
      await replaceEditorContent('　 ');
      await waitForAppState('get_e2e_debug_snapshot', 'Clear did not reach the memo', s => s.dirty === true);
      await openMenu();
      await clickMenuButton('新規作成');
      await waitForAppState('get_e2e_debug_snapshot', 'Protected memo did not close', s => s.activeDocument === null);
      assert.equal(readFileSync(updatedPath, 'utf8'), '');
      assert.deepEqual(readFileSync(join(updatedFolder, 'logo.png')), image);
      assert.deepEqual((await invokeTauri('get_recent_files')).map(item => item.filePath), [updatedPath]);

      // The tray editor reserved a separate, initially empty file on launch.
      const tray = 'tray-untitled-1';
      await browser.switchToWindow(tray);
      await $(editorSelector).waitForDisplayed();
      const draft = await snapshot();
      const reserved = await invokeTauri('get_startup_memo');
      assert.equal(draft.activeDocument, reserved.filePath);
      assert.equal(readFileSync(reserved.filePath, 'utf8'), '');
      // A same-second launch has a sequence in its reservation. Only the
      // timestamp participates in the first heading collision.
      const created = basename(reserved.fileName, '.md').slice(0, 19);
      assert.notEqual(reserved.filePath, timestampPath);
      await pasteImage(image, 'first.png');
      const firstPaste = await waitForAppState('get_e2e_debug_snapshot', 'First paste into a reserved memo did not save',
        state => state.activeDocument && !state.dirty && existsSync(state.activeDocument)
          && readFileSync(state.activeDocument, 'utf8') === '![](first.png)');
      assert.equal(readFileSync(firstPaste.activeDocument, 'utf8'), '![](first.png)');
      assert.deepEqual(readFileSync(join(dirname(firstPaste.activeDocument), 'first.png')), image);
      const duplicateName = '改名後_' + created;
      const duplicate = join(memoDirectory, duplicateName, duplicateName + '.md');
      await replaceEditorContent('### 改名後\n\n![](first.png)');
      await waitForSavedMemo(duplicate, '### 改名後\n\n![](first.png)');
      assert.equal(readFileSync(updatedPath, 'utf8'), '');
      await replaceEditorContent('　');
      await waitForAppState('get_e2e_debug_snapshot', 'Clear before tray close failed', s => s.dirty);
      await browser.switchToWindow('main');
      // Use the same scoped event as the native CloseRequested handler.
      await browser.execute(label => window.__TAURI__.event.emitTo(label, 'window-close-requested'), tray);
      await browser.waitUntil(async () => !(await browser.getWindowHandles()).includes(tray), {
        timeoutMsg: 'The tray window did not complete the memo close operation',
      });
      assert.equal(readFileSync(duplicate, 'utf8'), '');
      assert.deepEqual(readFileSync(join(dirname(duplicate), 'first.png')), image);
      assert.deepEqual((await invokeTauri('get_recent_files')).map(item => item.filePath), [duplicate, updatedPath]);
    });
  } else if (phase === 'cleanup') {
    it('leaves a completely unused startup memo without storing a history entry or leaving a folder', async () => {
      await $(editorSelector).waitForDisplayed();
      const reserved = await invokeTauri('get_startup_memo');
      await waitForAppState('get_e2e_debug_snapshot', 'Expected reserved startup file',
        state => state.activeDocument === reserved.filePath && !state.dirty);
      assert.equal(readFileSync(reserved.filePath, 'utf8'), '');
      const before = await invokeTauri('get_recent_files');
      assert.ok(before.length && before.every(file => file.filePath !== reserved.filePath));
      const listed = await invokeTauri('search_saved_memos', { query: '' });
      assert.ok(listed.every(file => file.filePath !== reserved.filePath));
      await openMenu();
      await clickMenuButton('新規作成');
      await waitForAppState('get_e2e_debug_snapshot', 'The unused memo was not released',
        state => state.activeDocument === null && !existsSync(dirname(reserved.filePath)));
      assert.deepEqual(await invokeTauri('get_recent_files'), before);
      assert.deepEqual(await invokeTauri('search_saved_memos', { query: '' }), listed);
    });
  } else {
    throw new Error('The memo specification must run with the Tauri E2E memo workflow');
  }
});
