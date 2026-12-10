import test from "node:test";
import assert from "node:assert/strict";
import { createVirtualId, isCollectibleId } from "../src/ids.js";

test("generated virtual IDs use the internal +1 format", () => {
  const id = createVirtualId();
  assert.match(id, /^\\+1 [0-9]{4} [0-9]{4}$/);
});

test("collectible IDs accept +888 followed by 4 to 8 digits", () => {
  assert.equal(isCollectibleId("+888 8888"), true);
  assert.equal(isCollectibleId("+888 12345678"), true);
  assert.equal(isCollectibleId("+888 88"), false);
  assert.equal(isCollectibleId("+1 1234 5678"), false);
  assert.equal(isCollectibleId("888 8888"), false);
});
