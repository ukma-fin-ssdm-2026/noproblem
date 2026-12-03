import assert from "node:assert/strict";
import test from "node:test";

import { ParagraphLocks } from "./paragraph-locks.js";

test("does not request a lock that is already locally granted", () => {
  const messages = [];
  const locks = new ParagraphLocks({
    root: {},
    getCanEdit: () => true,
    getClient: () => ({
      send(message) {
        messages.push(message);
        return true;
      },
    }),
    getPresenceName: () => null,
  });
  locks.online = true;
  locks.localGrants.add(42);

  locks.acquire(42);

  assert.deepEqual(messages, []);
});

// p.s. File was created by Copilot and reviewed by Olha Bidochka