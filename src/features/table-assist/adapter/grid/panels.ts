import { createTableMenu, focusMenu, type TableMenuGroup } from "../tableMenu";
import { label } from "./labels";
import { button, el } from "./widget";

export function position(panel: HTMLElement, x: number, y: number, above = y) {
  const bounds = panel.getBoundingClientRect();
  const top = y + bounds.height + 4 > innerHeight && above - bounds.height >= 4 ? above - bounds.height : y;
  panel.style.top = Math.max(4, Math.min(top, innerHeight - bounds.height - 4)) + "px";
  panel.style.left = Math.max(4, Math.min(x, innerWidth - bounds.width - 4)) + "px";
}
type Choice = [id: string, title: string];
export class Panels {
  panel?: HTMLElement;
  modal?: HTMLDialogElement;
  private notice?: HTMLElement;
  private timer?: number;

  constructor(private host: HTMLElement) {}
  close() {
    this.panel?.remove();
    this.panel = undefined;
  }
  destroy() {
    this.close();
    this.modal?.close();
    this.notice?.remove();
    clearTimeout(this.timer);
  }
  toast(message: string) {
    if (!message) return;
    clearTimeout(this.timer);
    this.notice?.remove();
    const notice = this.notice = el("div", "kg-portal kg-toast", message);
    notice.setAttribute("role", "status");
    document.body.append(notice);
    const rect = this.host.getBoundingClientRect();
    position(notice, rect.left + 8, rect.bottom - notice.offsetHeight - 8);
    this.timer = window.setTimeout(() => notice.remove(), 4800);
  }
  menu(x: number, y: number, groups: TableMenuGroup[], shortcut: (id: string) => string,
    choose: (action: string) => void, dismiss: () => void) {
    this.close();
    const panel = this.panel = createTableMenu(this.host.ownerDocument, groups, shortcut,
      id => { this.close(); choose(id); }, () => { this.close(); dismiss(); });
    panel.classList.add("kg-panel");
    this.host.ownerDocument.body.append(panel);
    position(panel, x, y);
    focusMenu(panel);
  }
  // Native dialogs also work in WebView2 without window.prompt or the Tauri dialog plugin.
  choose(title: string, choices: Choice[], text = "", initial?: string): Promise<string | null> {
    const dialog = this.dialog(title);
    if (text) dialog.append(el("pre", "", text));
    const field = initial === undefined ? null : el("input");
    if (field) {
      field.setAttribute("aria-label", title);
      field.value = initial ?? "";
      field.onkeydown = event => {
        if (!event.isComposing && event.key === "Enter") dialog.close(choices[0][0]);
      };
      dialog.append(field);
    }
    const footer = el("footer");
    const cancel = button("cancel", label("キャンセル"));
    cancel.onclick = () => dialog.close();
    footer.append(cancel);
    for (const [id, name] of choices) {
      const b = button(id, name);
      if (choices.length === 1) b.classList.add("kg-primary");
      b.onclick = () => dialog.close(id);
      footer.append(b);
    }
    dialog.append(footer);
    const result = this.show(dialog);
    if (field) { field.focus(); field.select(); }
    return result.then(value => value ? field?.value.trim() ?? value : null);
  }
  confirm(title: string, text = "") {
    return this.choose(title, [["apply", label("変更を適用")]], text);
  }
  dialog(title: string) {
    this.modal?.close();
    const dialog = el("dialog", "kg-portal kg-dialog");
    dialog.setAttribute("aria-label", title);
    dialog.append(el("h2", "", title));
    return dialog;
  }
  show(dialog: HTMLDialogElement): Promise<string | null> {
    this.modal = dialog;
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.onclose = () => {
        if (this.modal === dialog) this.modal = undefined;
        dialog.remove();
        resolve(dialog.returnValue || null);
      };
      dialog.showModal();
    });
  }
}
