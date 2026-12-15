const DEVICE_STORAGE_KEY = "guifen-web-satellite-device-id";

function generateUUID(): string {
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** 获取或创建当前浏览器独立的桂芬儿终端 ID。 */
export function getOrCreateDeviceId(): string {
  const savedId = window.localStorage.getItem(DEVICE_STORAGE_KEY);

  if (
    savedId &&
    /^guifen-web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(savedId)
  ) {
    return savedId;
  }

  const newId = `guifen-web-${generateUUID()}`;
  window.localStorage.setItem(DEVICE_STORAGE_KEY, newId);

  return newId;
}
