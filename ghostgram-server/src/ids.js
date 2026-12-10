import { randomInt } from "node:crypto";

export function createVirtualId() {
  const value = randomInt(10_000_000, 100_000_000).toString();
  return "+1 " + value.slice(0, 4) + " " + value.slice(4);
}

export function isCollectibleId(value) {
  return typeof value === "string" && /^[+]888 [0-9]{4,8}$/.test(value);
}
