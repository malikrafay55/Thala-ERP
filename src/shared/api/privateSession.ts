// A new key is injected on each native launch. WebView storage contains only
// authenticated ciphertext. This protects at-rest data, not a compromised renderer.
const cache = new Map<string, string>();
const pending = new Map<string, symbol>();
const utf8 = new TextEncoder();
let key: CryptoKey | undefined;
let closed = false;

export async function restoreSession() {
  const hex = window.__CLINIC__?.sessionKey;
  if (window.__CLINIC__) delete window.__CLINIC__.sessionKey;
  if (hex && /^[a-f0-9]{64}$/i.test(hex)) {
    key = await crypto.subtle.importKey(
      "raw",
      Uint8Array.from(hex.match(/../g)!, (x) => parseInt(x, 16)),
      "AES-GCM",
      false,
      ["encrypt", "decrypt"],
    );
  }
  for (const name of Object.keys(sessionStorage)) {
    if (!name.startsWith("thalas:")) continue;
    try {
      if (!key) throw Error();
      const bytes = Uint8Array.from(atob(sessionStorage.getItem(name)!), (c) =>
        c.charCodeAt(0),
      );
      const data = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: bytes.slice(0, 12),
          additionalData: utf8.encode(name),
        },
        key,
        bytes.slice(12),
      );
      cache.set(name, new TextDecoder().decode(data));
    } catch {
      // Includes legacy plaintext and entries from a previous launch.
      sessionStorage.removeItem(name);
    }
  }
}

export const privateSession = {
  getItem(name: string) {
    return cache.get(name);
  },
  setItem(name: string, value: string) {
    if (!name.includes(":registration:")) closed = false;
    if (closed) return;
    cache.set(name, value);
    if (!key) return;
    const revision = Symbol();
    pending.set(name, revision);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    void crypto.subtle
      .encrypt(
        { name: "AES-GCM", iv, additionalData: utf8.encode(name) },
        key,
        utf8.encode(value),
      )
      .then((data) => {
        if (pending.get(name) !== revision) return;
        const bytes = new Uint8Array(12 + data.byteLength);
        bytes.set(iv);
        bytes.set(new Uint8Array(data), 12);
        let encoded = "";
        for (const byte of bytes) encoded += String.fromCharCode(byte);
        sessionStorage.setItem(name, btoa(encoded));
      })
      .catch(() => {
        if (pending.get(name) !== revision) return;
        sessionStorage.removeItem(name);
        window.alert(
          "Session changes are in memory only. Save your work before refreshing.",
        );
      });
  },
  removeItem(name: string) {
    pending.delete(name);
    cache.delete(name);
    sessionStorage.removeItem(name);
  },
  clear() {
    closed = true;
    for (const name of cache.keys()) this.removeItem(name);
  },
};
