import { browserGridFolder as folder } from "../../../../adapters/browser/browserGridFolder";
import { gridWorkspace, watchGridWorkspace } from "../../../../adapters/tauri/tauriGrid";
import { findSingleReplacement } from "../../../../adapters/editor/codeMirrorDocumentChanges";
import type { GridFile, GridWorkspaceIntent } from "../../../../contracts/generated";
import { attachGridSave } from "../../../../infra/gridDocuments";
import { isTauri } from "../../../../runtime/runtime";
import { gridModule, remotePatches, type Rect } from "./api";
import { label, warning } from "./labels";
import type { Panels } from "./panels";
import type { LinkedTables } from "./picker";
import type { GridSession } from "./session";
import { gridConfig, type TableEntry } from "./state";
import { button } from "./widget";

type Pick = { path: string; name: string; table: number; rect: Rect; add: boolean };
type Message = { token: string; request: boolean; pick?: Pick };

/** Range offers carry a location, never the other window's working values.
 * The receiving document must be able to open the saved source itself. */
export class GridLinks implements LinkedTables {
  private cleanup: (() => void)[] = [];
  private channel?: BroadcastChannel;
  private token = "";
  private peer = "";
  private appendOnly = false;
  private timer?: number;
  private generation = 0;
  private disposed = false;
  private pending: string[] = [];
  private readonly desktop = isTauri();
  private get config() { return this.session.view.state.facet(gridConfig); }
  private get path() { return this.desktop ? this.config.path : folder.path; }
  constructor(
    private session: GridSession, private panels: Panels,
    private pick: (path: string, name: string, rect: Rect, add: boolean) => void,
  ) {
    const id = this.config.session;
    if (id) this.cleanup.push(attachGridSave(id, () => {
      const changes = this.session.transforms.slice();
      return version => {
        this.session.transforms.splice(0, changes.length);
        const update = this.desktop && version
          ? gridWorkspace(id, { kind: "saved", version, changes })
          : folder.saved(changes);
        void update.catch(e => { if (!this.disposed) panels.toast(warning(e)); });
      };
    }));
    if (this.desktop) {
      if (id) void watchGridWorkspace(this.schedule).then(stop => {
        if (this.disposed) stop(); else this.cleanup.push(stop);
      }).catch(() => {});
    } else {
      this.cleanup.push(folder.attach({
        notify: this.schedule,
        working: () => session.view.state.doc.toString(),
        replace: (before, next) => {
          if (session.view.state.doc.toString() !== before || this.disposed) throw "history_conflict";
          session.derived(remotePatches(before, next) ?? [findSingleReplacement(before, next)]);
        },
      }));
    }
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("cerudew-grid-range-v1");
      this.channel.onmessage = event => this.receive(event.data as Message);
    }
  }
  private request(intent: GridWorkspaceIntent) {
    if (!this.config.session || !this.path) throw "save_document_first";
    return gridWorkspace(this.config.session, intent);
  }
  async list() {
    if (!this.desktop) return folder.list();
    const { paths, pending } = await this.request({ kind: "list" });
    this.pending = pending;
    return paths;
  }
  async folder() {
    if (this.desktop) await this.request({ kind: "folder" });
    else await folder.choose();
    this.schedule();
  }
  private async load(path: string): Promise<GridFile> {
    const file = this.desktop ? (await this.request({ kind: "read", path })).file : await folder.read(path);
    if (!file) throw "missing_file";
    return file;
  }
  async read(path: string): Promise<GridFile> {
    const file = await this.load(path);
    if (this.disposed) throw "history_conflict";
    this.session.files = [...this.session.files.filter(f => f.path !== path), file];
    return file;
  }
  async name(file: GridFile, table: number): Promise<GridFile | null> {
    const name = await this.panels.choose(label("無名の表を参照するため、次の表名を保存する"),
      [["name", label("変更を適用")]], file.path, file.tables[table].name);
    if (!name || this.disposed) return null;
    const saved = this.desktop ? (await this.request({
      kind: "name", path: file.path, version: file.version, table, name,
    })).file : await folder.name(file, table, name);
    if (saved && !this.disposed) this.session.files = [...this.session.files.filter(f => f.path !== saved.path), saved];
    return saved;
  }
  private receive(message: Message) {
    if (message.pick && this.token && message.token === this.token) {
      void this.receivePick(message.pick).catch(e => {
        if (!this.disposed && this.token === message.token) this.panels.toast(warning(e));
      });
    } else if (message.request) this.peer = message.token;
    else if (message.token === this.peer) this.peer = "";
  }
  private async receivePick(pick: Pick) {
    const token = this.token;
    if (!token || !this.path || pick.path === this.path || this.appendOnly && !pick.add) return;
    const dir = new (gridModule().WebGridDirectory)();
    const relative = dir.relative(this.path.replace(/\\/g, "/"), pick.path.replace(/\\/g, "/"));
    dir.free();
    if (!relative) throw "invalid_path";
    const file = await this.read(relative);
    if (this.token !== token || this.appendOnly && !pick.add) return;
    const t = file.tables[pick.table];
    if (!t || t.name !== pick.name || pick.rect[2] >= t.rows.length || pick.rect[3] >= t.rows[0].length) throw "save_reference_first";
    const saved = t.named ? file : await this.name(file, pick.table);
    if (saved && this.token === token && !this.disposed) this.pick(relative, saved.tables[pick.table].name, pick.rect, pick.add);
  }
  requestPick(enabled: boolean, appendOnly = false) {
    this.appendOnly = appendOnly;
    if (enabled === !!this.token) return;
    if (enabled) this.token = crypto.randomUUID();
    this.channel?.postMessage({ token: this.token, request: enabled });
    if (!enabled) this.token = "";
  }
  offer(entry: TableEntry, rect: Rect, add: boolean) {
    if (!this.peer || !this.path) return;
    const pick = { path: this.path, name: entry.data.name, table: this.session.index(entry.id), rect, add };
    this.channel?.postMessage({ token: this.peer, pick });
  }
  schedule = () => {
    if (this.disposed) return;
    ++this.generation;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.refresh(), 90);
  };
  /** Resolve typed links before Save even when its shortcut beats the debounce. */
  async settle() {
    if (this.session.layout.links.length) await this.refresh();
  }
  async refresh() {
    if (this.disposed) return;
    clearTimeout(this.timer);
    const generation = ++this.generation;
    const paths = this.session.layout.links;
    // Publish one coherent snapshot. A previous refresh must never overwrite
    // a newer read or reintroduce a link the user has just removed.
    const saved: (GridFile | null)[] = [];
    for (let i = 0; i < paths.length; i += 8) {
      if (this.disposed || generation !== this.generation) return;
      saved.push(...await Promise.all(paths.slice(i, i + 8).map(path => this.load(path).catch(() => null))));
    }
    if (this.disposed || generation !== this.generation) return;
    this.session.files = saved.filter((f): f is GridFile => f !== null);
    if (paths.length && this.session.view.composing) { this.schedule(); return; }
    if (paths.length) {
      await this.session.run(0, { kind: "recalculate", volatile: false }, true);
    }
    if (this.desktop && this.config.path && this.config.session) {
      try {
        const { pending } = await this.request({ kind: "pending" });
        if (generation !== this.generation) return;
        this.pending = pending;
      }
      catch { return; }
    } else this.pending = folder.failures;
    this.paint();
  }
  paint() {
    if (this.disposed) return;
    for (const bar of this.session.view.dom.querySelectorAll(".kg-bar")) {
      const present = bar.querySelector<HTMLElement>(".kg-pending");
      if (!this.pending.length) { present?.remove(); continue; }
      const retry = present ?? button("pending", "⚠ " + label("更新待ち"));
      retry.title = this.pending.map(warning).join("\n");
      if (!present) bar.querySelector(".kg-menu")?.before(retry);
    }
  }
  async retry() {
    if (!await this.panels.choose(label("更新待ち"), [["retry", label("再試行")]], this.pending.map(warning).join("\n"))) return;
    if (this.desktop) await this.request({ kind: "retry" });
    else await folder.retry();
    await this.refresh();
  }
  destroy() {
    this.disposed = true;
    this.requestPick(false);
    this.channel?.close();
    this.cleanup.forEach(stop => stop());
    clearTimeout(this.timer);
  }
}
