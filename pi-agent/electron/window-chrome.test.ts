import assert from "node:assert/strict";
import test from "node:test";
import { windowChrome } from "./window-chrome.ts";

test("native caption symbols use the strong ink colors while keeping a continuous transparent overlay", () => {
  assert.deepEqual(windowChrome(false), { backgroundColor: "#f3f2ee", overlay: { color: "#00000000", symbolColor: "#1f1d1a", height: 44 } });
  assert.deepEqual(windowChrome(true), { backgroundColor: "#121211", overlay: { color: "#00000000", symbolColor: "#f5f0e8", height: 44 } });
});
