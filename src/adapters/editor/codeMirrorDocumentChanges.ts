import type { Text, Transaction } from "@codemirror/state";
import type { EditorTextChange, EditorTransaction } from "../../application/editorSession/editorDocumentPort";

/** Check only the adjacent code units, including for a large CodeMirror rope. */
function isInsideSurrogatePair(value: string | Text, offset: number): boolean {
  if (offset <= 0 || offset >= value.length) return false;
  const point = typeof value === "string"
    ? value.codePointAt(offset - 1)
    : value.sliceString(offset - 1, offset + 1).codePointAt(0);
  return point !== undefined && point > 0xffff;
}

/**
 * CodeMirror diffs UTF-16 units. Switching IME candidates such as 🔴 → 🟣
 * can replace only the low surrogate. Rust needs whole Unicode scalars for
 * both the old range and the inserted text. Widen only the outgoing change,
 * leaving the composing DOM, selection and CodeMirror history intact.
 */
export function toEditorTransaction(transaction: Transaction): EditorTransaction {
  const before = transaction.startState.doc;
  const changes: EditorTextChange[] = [];
  transaction.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    const left = isInsideSurrogatePair(before, fromA) ? 1 : 0;
    const right = fromA === toA ? left : isInsideSurrogatePair(before, toA) ? 1 : 0;
    changes.push({
      fromUtf16: fromA - left,
      toUtf16: toA + right,
      insert: left || right ? transaction.newDoc.sliceString(fromB - left, toB + right) : inserted.toString(),
    });
  });
  return { beforeLengthUtf16: before.length, changes };
}

/** Apply a remote snapshot to CodeMirror using the same scalar boundaries. */
export function findSingleReplacement(current: string, next: string): {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
} {
  let prefix = 0;
  const prefixLimit = Math.min(current.length, next.length);
  while (prefix < prefixLimit && current.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }
  if (prefix > 0 && isInsideSurrogatePair(current, prefix)) {
    prefix -= 1;
  }

  let currentSuffix = current.length;
  let nextSuffix = next.length;
  while (
    currentSuffix > prefix
    && nextSuffix > prefix
    && current.charCodeAt(currentSuffix - 1) === next.charCodeAt(nextSuffix - 1)
  ) {
    currentSuffix -= 1;
    nextSuffix -= 1;
  }
  if (isInsideSurrogatePair(current, currentSuffix)) {
    currentSuffix += 1;
    nextSuffix += 1;
  }

  return {
    from: prefix,
    to: currentSuffix,
    insert: next.slice(prefix, nextSuffix),
  };
}
