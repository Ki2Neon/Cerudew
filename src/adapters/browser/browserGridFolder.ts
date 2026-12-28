import type { GridFile, GridJob, GridTransform, GridUpdate, GridWrite } from "../../contracts/generated";
import { currentGridHandle } from "../../infra/gridDocuments";
import { loadCerudewWebModuleSync } from "../../wasm/cerudewWeb";

type Folder = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<Folder | FileSystemFileHandle>;
  queryPermission?(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "readwrite" }): Promise<PermissionState>;
};
type Host = Window & {
  showDirectoryPicker?(opts: { mode: "readwrite" }): Promise<Folder>;
  FileSystemObserver?: new (callback: () => void) => {
    observe(handle: Folder, options: { recursive: true }): Promise<void>;
    disconnect(): void;
  };
};
type GridHook = {
  notify: () => void;
  working: () => string;
  replace: (current: string, next: string) => void;
};
type Read = { version: string; source: string };
type RustDirectory = InstanceType<ReturnType<typeof loadCerudewWebModuleSync>["WebGridDirectory"]>;
const markdown = /\.(?:md|markdown|mkd|mdown)$/i;
async function read(file: File): Promise<Read> {
  const bytes = await file.arrayBuffer();
  // Preserve UTF-8 BOMs across opaque file revisions.
  const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return { source, version: Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") };
}

/** Handles are capabilities. The Rust catalog only sees paths relative to the
 * granted folder. No path from Markdown is ever passed to getFileHandle. */
export class BrowserGridFolder {
  private root?: Folder;
  private hook?: GridHook;
  private readonly handles = new Map<string, FileSystemFileHandle>();
  private readonly stamps = new Map<string, string>();
  private readonly manual = new Map<string, File>();
  private readonly pending = new Map<string, { job: GridJob; version: string; reason: string }>();
  private catalog?: RustDirectory;
  private timer?: number;
  private observer?: { disconnect(): void };
  private queue = Promise.resolve();
  private origin = "";
  private notice = "";
  get path() { return this.origin; }
  get active() { return !!this.root || !!this.manual.size; }
  get failures() { return [...this.pending].map(([path, p]) => path + " · " + p.reason).concat(this.notice ? [this.notice] : []); }
  private get rust() { return this.catalog ??= new (loadCerudewWebModuleSync().WebGridDirectory)(); }
  private serial<T>(task: () => Promise<T>) {
    const result = this.queue.then(task);
    this.queue = result.then(() => {}, () => {});
    return result;
  }
  attach(hook: GridHook) {
    this.hook = hook;
    if (this.root) void this.serial(() => this.locate()).then(hook.notify);
    return () => { if (this.hook === hook) this.hook = undefined; };
  }
  private async locate() {
    const handle = currentGridHandle();
    const path = handle ? await this.root?.resolve(handle as FileSystemFileHandle).catch(() => null) : null;
    this.origin = path?.join("/") ?? "";
  }
  private async enumerate(dir: Folder, prefix: string, found: Map<string, FileSystemFileHandle>) {
    for await (const handle of dir.values()) {
      if (handle.kind === "directory") {
        const directory = handle.name.toLowerCase();
        if ([".git", ".hg", ".svn", ".obsidian"].includes(directory) || directory.startsWith(".cerudew-transfer-")) continue;
        await this.enumerate(handle, prefix + handle.name + "/", found);
      } else if (markdown.test(handle.name)) found.set(prefix + handle.name, handle);
    }
  }
  async choose() {
    const host = window as Host;
    if (!host.showDirectoryPicker) return this.selectFiles();
    const folder = await host.showDirectoryPicker({ mode: "readwrite" });
    if (folder.requestPermission && await folder.requestPermission({ mode: "readwrite" }) !== "granted") throw "folder_permission";
    await this.serial(async () => {
      this.stop();
      this.root = folder;
      await this.locate();
      if (!this.origin) { this.stop(); throw "save_document_first"; }
      await this.scan(true);
      const check = () => void this.poll();
      if (host.FileSystemObserver) {
        const observer = new host.FileSystemObserver(check);
        try {
          await observer.observe(folder, { recursive: true });
          this.observer = observer;
        } catch { observer.disconnect(); }
      }
      if (!this.observer) this.timer = window.setInterval(check, 5000);
      this.hook?.notify();
    });
  }
  /** Read-only fallback for browsers without directory capabilities. */
  async selectFiles() {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".md,.markdown,.mkd,.mdown";
    picker.multiple = true;
    const files = await new Promise<File[]>(resolve => {
      picker.onchange = () => resolve(Array.from(picker.files ?? []));
      picker.oncancel = () => resolve([]);
      picker.click();
    });
    if (!files.length) return;
    await this.serial(async () => {
      this.stop();
      this.origin = "_current.md";
      for (const file of files) {
        const { version, source } = await read(file);
        this.manual.set(file.name, file);
        this.rust.observe(file.name, version, source, "null");
      }
      this.hook?.notify();
    });
  }
  stop() {
    this.root = undefined;
    this.origin = "";
    this.handles.clear();
    this.manual.clear();
    this.pending.clear();
    this.stamps.clear();
    this.catalog?.free();
    this.catalog = undefined;
    this.observer?.disconnect();
    this.observer = undefined;
    this.notice = "";
    clearInterval(this.timer);
  }
  async poll() {
    if (!this.root) return;
    try {
      await this.serial(() => this.scan(false));
    } catch (err) {
      this.notice = String(err);
      this.hook?.notify();
    }
  }
  async saved(changes: GridTransform[]) {
    if (!this.root) return;
    await this.serial(async () => { await this.locate(); await this.scan(false, changes); });
  }
  async retry() {
    if (!this.root) return;
    if (this.root.requestPermission && await this.root.requestPermission({ mode: "readwrite" }) !== "granted") throw "folder_permission";
    await this.serial(async () => {
      await this.scan(false);
      const jobs = [...this.pending.values()].map(p => p.job);
      await this.apply(JSON.parse(this.rust.retry(JSON.stringify(jobs))) as GridJob[]);
      this.hook?.notify();
    });
  }
  private async scan(initial: boolean, exact?: GridTransform[]) {
    const folder = this.root;
    if (!folder) return;
    if (folder.queryPermission && await folder.queryPermission({ mode: "readwrite" }) !== "granted") throw "folder_permission";
    this.notice = "";
    const found = new Map<string, FileSystemFileHandle>();
    await this.enumerate(folder, "", found);
    const changes: GridUpdate[] = [];
    for (const path of this.handles.keys()) if (!found.has(path)) {
      this.handles.delete(path);
      this.stamps.delete(path);
      const change = JSON.parse(this.rust.remove(path));
      if (change) changes.push(change);
    }
    for (const [path, handle] of found) {
      this.handles.set(path, handle);
      const file = await handle.getFile();
      const stamp = file.lastModified + "/" + file.size;
      if (this.stamps.get(path) === stamp && !(exact && path === this.origin)) continue;
      const { version, source } = await read(file);
      const change = JSON.parse(this.rust.observe(path, version, source, JSON.stringify(path === this.origin ? exact ?? null : null)));
      this.stamps.set(path, stamp);
      if (change) changes.push(change);
    }
    if (!initial && changes.length) {
      await this.apply(JSON.parse(this.rust.plan(JSON.stringify(changes))) as GridJob[]);
      this.hook?.notify();
    }
  }
  private async checked(path: string, version: string) {
    const handle = this.handles.get(path);
    if (!handle) throw "missing_file";
    const { version: actual, source } = await read(await handle.getFile());
    if (version !== actual) throw "external_document_changed";
    return { handle, source };
  }
  private async write(path: string, version: string, content: string) {
    const { handle, source } = await this.checked(path, version);
    if (source === content) return;
    const writable = await handle.createWritable();
    try {
      await writable.write(content);
      await this.checked(path, version);
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      throw err;
    }
    const file = await handle.getFile();
    const after = await read(file);
    if (after.source !== content) throw "external_document_changed";
    this.rust.observe(path, after.version, content, "[]");
    this.stamps.set(path, file.lastModified + "/" + file.size);
  }
  private async apply(jobs: GridJob[]) {
    for (const job of jobs) {
      const { path } = job;
      const raw = JSON.stringify(job);
      let version = "";
      try {
        const write = JSON.parse(this.rust.prepare(raw, null)) as GridWrite;
        version = write.version;
        const pending = this.pending.get(path);
        if (pending && (pending.version !== version || JSON.stringify(pending.job) !== raw)) throw "external_document_changed";
        for (const [input, rev] of write.dependencies) {
          if (this.pending.has(input)) throw "upstream_pending";
          await this.checked(input, rev);
        }
        const open = this.hook && path === this.origin;
        if (!open || write.structural) await this.write(path, version, write.content);
        if (open && this.hook) {
          const before = this.hook.working();
          const work = JSON.parse(this.rust.prepare(raw, before)) as GridWrite;
          if (work.content !== before) this.hook.replace(before, work.content);
        }
        this.pending.delete(path);
      } catch (err) {
        if (!this.pending.has(path)) this.pending.set(path, { job, version, reason: String(err) });
      }
    }
  }
  list(): Promise<string[]> {
    return this.serial(async () => this.origin ? JSON.parse(this.rust.list(this.origin)) : []);
  }
  async read(path: string): Promise<GridFile> {
    return this.serial(async () => {
      if (!this.origin) throw "folder_permission";
      const file = JSON.parse(this.rust.read(this.origin, path)) as GridFile;
      if (this.root) {
        const key = this.rust.resolve(this.origin, path);
        if (!key) throw "invalid_path";
        await this.checked(key, file.version);
      }
      return file;
    });
  }
  async name(file: GridFile, table: number, name: string): Promise<GridFile> {
    return this.serial(async () => {
      if (!this.root) throw "save_reference_first";
      const key = this.rust.resolve(this.origin, file.path);
      if (!key || key === this.origin) throw "invalid_path";
      const content = this.rust.name(this.origin, file.path, file.version, table, name);
      await this.write(key, file.version, content);
      return JSON.parse(this.rust.read(this.origin, file.path)) as GridFile;
    });
  }
}
export const browserGridFolder = new BrowserGridFolder();
