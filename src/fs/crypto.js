// Filename: src/fs/crypto.js
// Placement: new file

export async function encryptIfNeeded(data) {
  if (typeof data !== "string") return data;
  return btoa(unescape(encodeURIComponent(data)));
}

export async function decryptIfNeeded(data) {
  if (typeof data !== "string") return data;
  try {
    return decodeURIComponent(escape(atob(data)));
  } catch {
    throw new Error("ECRYPT: unable to decrypt");
  }
}
