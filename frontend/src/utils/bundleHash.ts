// sha256 of chart bytes (#561). The hash is what lets a recipient recognise a
// chart they already hold and reuse it instead of saving a second copy, so it
// must be computed over exactly the bytes that travel in the zip.
//
// WebCrypto only — no dependency, available in every browser the app supports
// (it needs a secure context, which the app always has) and in Node for tests.

export async function sha256Hex(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // A fresh ArrayBuffer: a Uint8Array view over a larger buffer would otherwise
  // hash the whole buffer, not the view — a silent wrong-hash bug.
  const digest = await crypto.subtle.digest('SHA-256', data.slice().buffer as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256HexOfBlob(blob: Blob): Promise<string> {
  return sha256Hex(await blob.arrayBuffer());
}
