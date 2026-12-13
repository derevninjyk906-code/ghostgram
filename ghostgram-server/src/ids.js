import { randomInt } from "node:crypto";

// Ghostgram virtual numbers are app-local identifiers, not telephone numbers.
// Regular accounts receive a number from the +1 or +44 namespace.
export function createVirtualId() {
  const prefix = randomInt(0, 2) === 0 ? "+1" : "+44";
  const value = randomInt(10_000_000, 100_000_000).toString();
  return prefix + " " + value.slice(0, 4) + " " + value.slice(4);
}

export function isVirtualId(value) {
  return typeof value === "string" && /^(?:\+1|\+44) [0-9]{4} [0-9]{4}$/.test(value);
}

export function isCollectibleId(value) {
  return typeof value === "string" && /^\+888 [0-9]{4,8}$/.test(value);
}
