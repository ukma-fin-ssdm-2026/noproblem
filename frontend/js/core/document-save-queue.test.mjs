import assert from "node:assert/strict";
import test from "node:test";

import { DocumentSaveQueue } from "./document-save-queue.js";

test("client errors remain buffered without automatic retries", async (t) => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
  t.after(() => {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  for (const status of [403, 409, 422]) {
    let attempts = 0;
    const queue = new DocumentSaveQueue({
      onState: () => {},
      debounceMs: 60_000,
      retryMs: 60_000,
    });
    const error = Object.assign(new Error("request rejected"), { status });
    queue.set(
      "paragraph:1",
      { content: "local text", formatType: "normal" },
      async () => {
        attempts += 1;
        throw error;
      },
    );

    assert.equal(await queue.flush("paragraph:1"), false);
    assert.equal(attempts, 1);
    assert.equal(queue.entries.get("paragraph:1").retryable, false);
    queue.retry();
    assert.equal(attempts, 1);
    assert.deepEqual(queue.entries.get("paragraph:1").value, {
      content: "local text",
      formatType: "normal",
    });
    queue.cancel("paragraph:1");
  }
});

test("continuous typing is still saved within maxWaitMs (FR-027)", async (t) => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
  t.after(() => {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  const saves = [];
  const queue = new DocumentSaveQueue({
    onState: () => {},
    debounceMs: 100,
    retryMs: 60_000,
    maxWaitMs: 200,
  });
  const save = async (value) => {
    saves.push({ value, at: Date.now() });
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Keystroke every 20 ms for 700 ms: a pure 100 ms debounce would never fire.
  const startedAt = Date.now();
  let text = "";
  while (Date.now() - startedAt < 700) {
    text += "a";
    queue.set("paragraph:1", text, save);
    await sleep(20);
  }

  assert.ok(saves.length >= 2, `expected periodic saves while typing, got ${saves.length}`);
  assert.ok(
    saves[0].at - startedAt < 400,
    `first save came ${saves[0].at - startedAt} ms after the first keystroke`,
  );

  await sleep(150);
  assert.equal(saves.at(-1).value, text);
  assert.equal(queue.hasPendingChanges, false);
});
