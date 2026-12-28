import { label } from "./labels";
import { el } from "./widget";

/** A transient editor in the table bar. The Rust rename action validates
 * the draft and owns both reference changes and table history. */
export class NameInput {
  readonly field = el("input", "kg-name-input");
  composing = false;
  private pending?: Promise<boolean>;

  constructor(
    readonly id: number,
    private original: string,
    private button: HTMLButtonElement,
    private rename: (draft: string) => Promise<boolean>,
    private close: (focus: boolean) => void,
  ) {
    const field = this.field;
    field.setAttribute("aria-label", label("表名"));
    field.autocomplete = "off";
    field.value = original;
    field.oninput = () => field.removeAttribute("aria-invalid");
    field.addEventListener("compositionstart", () => { this.composing = true; });
    field.addEventListener("compositionend", () => {
      this.composing = false;
      if (field !== document.activeElement) void this.commit(false);
    });
    field.onkeydown = event => {
      if (event.isComposing || this.composing || event.keyCode === 229) return;
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter") void this.commit(true);
      else if (!this.pending) this.close(true);
    };
    field.onblur = () => { if (field.isConnected) void this.commit(false); };
    this.attach(button);
    field.select();
  }

  /** CodeMirror can remount the widget after a remote value refresh. */
  attach(button: HTMLButtonElement) {
    this.button = button;
    button.hidden = true;
    button.after(this.field);
    this.field.focus({ preventScroll: true });
  }

  commit(focus: boolean): Promise<boolean> {
    if (this.composing) return Promise.resolve(false);
    // Enter, blur during widget replacement, and Save may all request the
    // same commit. Publish its promise before dispatch can replace the DOM.
    return this.pending ??= Promise.resolve().then(async () => {
      const value = this.field.value;
      if (value !== this.original && !await this.rename(value)) {
        this.pending = undefined;
        this.field.setAttribute("aria-invalid", "true");
        this.field.focus({ preventScroll: true });
        return false;
      }
      this.close(focus);
      return true;
    });
  }

  remove() {
    this.field.onblur = null;
    this.field.remove();
    this.button.hidden = false;
  }
}
