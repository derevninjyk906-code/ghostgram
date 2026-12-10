import test from "node:test";
import assert from "node:assert/strict";
import { createVirtualId, isVirtualId, isCollectibleId } from "../src/ids.js";

test("generated virtual IDs use the internal +1 or +44 format", () => {
  for (let index = 0; index < 100; index++) {
    const id = createVirtualId();
    assert.equal(isVirtualId(id), true);
  }
});

test("virtual IDs accept only the supported internal formats", () => {
  assert.equal(isVirtualId("+1 1234 5678"), true);
  assert.equal(isVirtualId("+44 1234 5678"), true);
  assert.equal(isVirtualId("+888 8888"), false);
  assert.equal(isVirtualId("+1 123 45678"), false);
  assert.equal(isVirtualId("1 1234 5678"), false);
});

test("collectible IDs accept +888 followed by 4 to 8 digits", () => {
  assert.equal(isCollectibleId("+888 8888"), true);
  assert.equal(isCollectibleId("+888 12345678"), true);
  assert.equal(isCollectibleId("+888 88"), false);
  assert.equal(isCollectibleId("+1 1234 5678"), false);
  assert.equal(isCollectibleId("888 8888"), false);
});
