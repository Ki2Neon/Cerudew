// The embedded driver awaits returned promises on /execute/sync. Its
// /execute/async callback posts a webdriver_async string to WebView2, where
// Tauri also decodes it as IPC and expects a numeric error callback ID.
export function invokeTauri(command, args = {}) {
  return browser.execute((name, payload) => window.__TAURI__.core.invoke(name, payload), command, args);
}

export function snapshot() {
  return invokeTauri('get_e2e_debug_snapshot');
}
