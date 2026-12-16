import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { getOrCreateDeviceId } from "./deviceIdentity.ts";

const originalWindow = globalThis.window;

function installWindow(initialValue = null) {
  const values = new Map();
  if (initialValue !== null) values.set("guifen-web-satellite-device-id", initialValue);
  const writes = [];
  let generation = 0;
  globalThis.window = {
    localStorage: {
      getItem(key) {
        return values.get(key) ?? null;
      },
      setItem(key, value) {
        values.set(key, value);
        writes.push([key, value]);
      }
    },
    crypto: {
      getRandomValues(bytes) {
        bytes.set([
          0x12, 0x34, 0x56, 0x78,
          0x12, 0x34,
          0x40, 0x00,
          0x80, 0x00,
          0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc + generation++
        ]);
        return bytes;
      }
    }
  };
  return { values, writes };
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
});

describe("stable browser terminal identity", () => {
  it("reuses an existing valid terminal ID without writing a replacement", () => {
    const existing = "guifen-web-123e4567-e89b-42d3-a456-426614174000";
    const state = installWindow(existing);

    assert.equal(getOrCreateDeviceId(), existing);
    assert.equal(getOrCreateDeviceId(), existing);
    assert.deepEqual(state.writes, []);
  });

  it("creates and persists a UUIDv4 terminal ID when none exists", () => {
    const state = installWindow();

    const first = getOrCreateDeviceId();
    assert.match(
      first,
      /^guifen-web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    assert.equal(state.values.get("guifen-web-satellite-device-id"), first);
    assert.deepEqual(state.writes, [["guifen-web-satellite-device-id", first]]);
    assert.equal(getOrCreateDeviceId(), first);
    assert.equal(state.writes.length, 1);
  });

  it("replaces malformed stored data but keeps a valid ID stable after storage is cleared", () => {
    const state = installWindow("not-a-terminal-id");

    const first = getOrCreateDeviceId();
    assert.match(first, /^guifen-web-/);
    assert.equal(state.writes.length, 1);

    state.values.delete("guifen-web-satellite-device-id");
    const second = getOrCreateDeviceId();
    assert.notEqual(second, first);
    assert.match(second, /^guifen-web-/);
    assert.equal(state.values.get("guifen-web-satellite-device-id"), second);
  });
});
