const VaultCrypto = (() => {
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function bufToB64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function b64ToBuf(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function generateSaltB64() {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return bufToB64(salt.buffer);
  }

  async function deriveMasterKey(password, saltB64, iterations = 150000) {
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: b64ToBuf(saltB64),
        iterations: iterations,
        hash: 'SHA-256'
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function hashVerifier(password, saltB64) {
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(password + ':VERIFIER'),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: b64ToBuf(saltB64),
        iterations: 150000,
        hash: 'SHA-256'
      },
      baseKey,
      256
    );
    return bufToB64(bits);
  }

  async function encryptObject(obj, cryptoKey) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = enc.encode(JSON.stringify(obj));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      cryptoKey,
      plaintext
    );
    return {
      iv: bufToB64(iv.buffer),
      data: bufToB64(ciphertext)
    };
  }

  async function decryptObject(envelope, cryptoKey) {
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBuf(envelope.iv) },
      cryptoKey,
      b64ToBuf(envelope.data)
    );
    return JSON.parse(dec.decode(decrypted));
  }

  async function sha256Text(text) {
    const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
    return bufToB64(digest);
  }

  return {
    generateSaltB64,
    deriveMasterKey,
    hashVerifier,
    encryptObject,
    decryptObject,
    sha256Text
  };
})();
