import assert from "node:assert/strict";
import test from "node:test";

import { countLabel } from "./page-state.js";

test("countLabel formats counts in Ukrainian locale", () => {
  assert.equal(countLabel(1234), "1\u202f234");
});

// p.s. File was created with Copilot assistance and reviewed by Olha Bidochka