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
