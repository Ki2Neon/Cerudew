import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { EditorState } from "@codemirror/state";
import { findSingleReplacement, toEditorTransaction } from "../../src/adapters/editor/codeMirrorDocumentChanges.ts";
import { EditorMutationQueue } from "../../src/adapters/editor/editorMutationQueue.ts";
import { EditorPresenterSource } from "../../src/application/editorSession/presenterSource.ts";

const desktopMarkdownInputSource = readFileSync(
  new URL("../../src/ui/components/DesktopMarkdownInput.tsx", import.meta.url),
  "utf8",
);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function insert(beforeLengthUtf16, offset, text) {
  return {
    beforeLengthUtf16,
    changes: [{ fromUtf16: offset, toUtf16: offset, insert: text }],
  };
}

test("keeps one request in flight and coalesces pending transactions", async () => {
  const first = deferred();
  const calls = [];
  const gateway = {
    async applyMutation(_sessionId, batch) {
      calls.push(structuredClone(batch));
      if (calls.length === 1) {
        return first.promise;
      }
      return {
        clientId: batch.clientId,
        batchId: batch.batchId,
        revision: batch.expectedRevision + 1,
        documentLengthUtf16: 4,
        isDirty: true,
        replayed: false,
      };
    },
  };
  const queue = new EditorMutationQueue(gateway, "session", 5, 1, { clientId: "client" });

  queue.enqueue(insert(1, 1, "a"));
  queue.enqueue(insert(2, 2, "b"));
  queue.enqueue(insert(3, 3, "c"));
  assert.equal(calls.length, 1);
  assert.equal(queue.hasPendingTransactions, true);

  first.resolve({
    clientId: "client",
    batchId: 1,
    revision: 6,
    documentLengthUtf16: 2,
    isDirty: true,
    replayed: false,
  });
  await queue.flush();

  assert.equal(calls.length, 2);
  assert.equal(calls[1].batchId, 2);
  assert.equal(calls[1].expectedRevision, 6);
  assert.equal(calls[1].transactions.length, 2);
  assert.equal(queue.revision, 7);
  assert.equal(queue.hasPendingTransactions, false);
});

test("retries the exact failed batch without advancing revision or batch id", async () => {
  const calls = [];
  let shouldFail = true;
  const gateway = {
    async applyMutation(_sessionId, batch) {
      calls.push(structuredClone(batch));
      if (shouldFail) {
        shouldFail = false;
        throw new Error("transport failure");
      }
      return {
        clientId: batch.clientId,
        batchId: batch.batchId,
        revision: batch.expectedRevision + 1,
        documentLengthUtf16: 2,
        isDirty: true,
        replayed: true,
      };
    },
  };
  const queue = new EditorMutationQueue(gateway, "session", 8, 1, { clientId: "client" });
  queue.enqueue(insert(1, 1, "x"));

  await assert.rejects(queue.flush(), /transport failure/u);
  assert.equal(queue.revision, 8);
  await queue.retryFailed();

  assert.deepEqual(calls[1], calls[0]);
  assert.equal(queue.revision, 9);
});

test("presenter receives acknowledged shifts once across retry and coalesced edits", async () => {
  const source = new EditorPresenterSource("session", () => {});
  const events = [];
  const stop = source.subscribe(event => events.push(event));
  let first = true;
  const queue = new EditorMutationQueue({
    async applyMutation(_, batch) {
      if (first) {
        first = false;
        throw new Error("ack lost");
      }
      return {
        clientId: batch.clientId, batchId: batch.batchId, revision: batch.expectedRevision + 1,
        documentLengthUtf16: batch.batchId === 1 ? 1 : 3, isDirty: true, replayed: batch.batchId === 1,
      };
    },
  }, source.sessionId, 7, 0, {
    onAcknowledged: (ack, batch) => source.acknowledge(ack.revision, batch.transactions),
  });
  const shift = line => ({ start: line, end: line, inserted: 1 });
  for (let line = 1; line <= 3; line++) {
    const transaction = insert(line - 1, line - 1, "\n");
    source.track(transaction, () => [shift(line)]);
    queue.enqueue(transaction);
  }
  await assert.rejects(queue.flush(), /ack lost/u);
  assert.deepEqual(events, []);
  await queue.retryFailed();
  assert.deepEqual(events, [
    { type: "shift", revision: 8, changes: [shift(1)] },
    { type: "shift", revision: 9, changes: [shift(2), shift(3)] },
  ]);
  stop();
  source.track(insert(3, 3, "\n"), () => assert.fail("idle source must skip line lookup"));
});

test("rejects frontend ordering drift before IPC", () => {
  const queue = new EditorMutationQueue(
    { applyMutation: async () => { throw new Error("must not run"); } },
    "session",
    1,
    3,
    { clientId: "client" },
  );

  assert.throws(() => queue.enqueue(insert(4, 0, "x")), /Mutation順序違反/u);
});

test("split emoji replacements use old offsets and the matching new text even after a length change", () => {
  const initial = EditorState.create({ doc: "🔴x😀" });
  const transaction = initial.update({ changes: [
    { from: 1, to: 2, insert: "🟣".slice(1) + "追加" },
    // U+1F600 and U+1FA00 share a low surrogate.
    { from: 3, to: 4, insert: "\u{1FA00}".slice(0, 1) },
  ] });
  assert.deepEqual(toEditorTransaction(transaction), {
    beforeLengthUtf16: 5,
    changes: [
      { fromUtf16: 0, toUtf16: 2, insert: "🟣追加" },
      { fromUtf16: 3, toUtf16: 5, insert: "\u{1FA00}" },
    ],
  });
  assert.deepEqual(findSingleReplacement("x🔴", "x🟣"), { from: 1, to: 3, insert: "🟣" });
  assert.deepEqual(findSingleReplacement("😀x", "\u{1FA00}x"), { from: 0, to: 2, insert: "\u{1FA00}" });
});

test("insertions and deletions between two surrogate halves expand both ends", () => {
  const pair = EditorState.create({ doc: "🟡" });
  const expanded = pair.update({ changes: { from: 1, insert: "🟣🟡".slice(1, -1) } });
  assert.deepEqual(toEditorTransaction(expanded).changes, [
    { fromUtf16: 0, toUtf16: 2, insert: "🟣🟡" },
  ]);
  const reduced = expanded.state.update({ changes: { from: 1, to: 3 } });
  assert.deepEqual(toEditorTransaction(reduced).changes, [
    { fromUtf16: 0, toUtf16: 4, insert: "🟡" },
  ]);
});

test("normalizes pasted CRLF and CR before mutation generation", () => {
  assert.doesNotMatch(desktopMarkdownInputSource, /EditorState\.lineSeparator\.of/u);

  const initial = EditorState.create({ doc: "start" });
  const transaction = initial.update({
    changes: {
      from: initial.doc.length,
      insert: "\r\nfirst\rsecond\nthird",
    },
  });
  assert.deepEqual(toEditorTransaction(transaction).changes, [
    { fromUtf16: 5, toUtf16: 5, insert: "\nfirst\nsecond\nthird" },
  ]);
  assert.equal(transaction.newDoc.toString(), "start\nfirst\nsecond\nthird");
});
