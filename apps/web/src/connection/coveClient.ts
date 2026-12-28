import { type CoveAction, type CoveResult } from "@t3tools/contracts/cove";

export type CoveDevice = {
  endpoint: string;
  deviceId: string;
  login: string;
  privateKey: CryptoKey;
};

export function coveEndpoint(address: string) {
  const url = new URL(address.trim());
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("endpoint");
  return url.origin;
}

const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

async function request(endpoint: string, path: string, body?: string, signature?: string) {
  const response = await fetch(coveEndpoint(endpoint) + "/v1/" + path, {
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          body,
          headers: {
            "Content-Type": "application/json",
            ...(signature ? { "X-Cove-Proof": signature } : {}),
          },
        }),
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "unavailable");
  return data;
}

export async function pairCove(address: string, code: string): Promise<CoveDevice> {
  const endpoint = coveEndpoint(address);
  const info = await request(endpoint, "health");
  if (info?.service !== "cove-remote" || info.version !== 2) throw new Error("incompatible");
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const key = base64(await crypto.subtle.exportKey("spki", keys.publicKey));
  const result = await request(endpoint, "pair", JSON.stringify({ code: code.trim(), key }));
  if (typeof result?.deviceId !== "string" || typeof result.login !== "string")
    throw new Error("incompatible");
  return { endpoint, deviceId: result.deviceId, login: result.login, privateKey: keys.privateKey };
}

export async function coveRequest(device: CoveDevice, action: CoveAction): Promise<CoveResult> {
  // A paired v1 server would silently discard the transcript while accepting a note.
  if ("messages" in action && action.messages?.length) {
    const info = await request(device.endpoint, "health");
    if (info?.service !== "cove-remote" || info.version !== 2) throw new Error("incompatible");
  }
  const payload = JSON.stringify({
    deviceId: device.deviceId,
    // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- The device proof is shared with the dependency-free Node client test.
    nonce: crypto.randomUUID(),
    at: Date.now(),
    action,
  });
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    device.privateKey,
    new TextEncoder().encode(payload),
  );
  const result = await request(device.endpoint, "action", payload, base64(signature));
  if (result?.login !== device.login) throw new Error("incompatible");
  return result;
}

// Store a non-exportable device key in this client profile, never in synced settings.
export async function coveDeviceStore(change?: CoveDevice | null): Promise<CoveDevice | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("t3-cove-device", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("devices");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(new Error("storage"));
  });
  try {
    return await new Promise<CoveDevice | null>((resolve, reject) => {
      const tx = db.transaction("devices", change === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("devices");
      if (change === null) store.delete("current");
      else if (change) store.put(change, "current");
      const read = store.get("current");
      tx.oncomplete = () => resolve(read.result ?? null);
      tx.onabort = () => reject(new Error("storage"));
    });
  } finally {
    db.close();
  }
}
