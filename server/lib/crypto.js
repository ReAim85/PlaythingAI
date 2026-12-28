// Encrypts secrets we must store and use later (bring-your-own Gemini keys) with AES-256-GCM. The key is
// ENCRYPTION_KEY (32 random bytes, base64), which lives only in the environment, never in the database.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "../config.js";

const ALGORITHM = "aes-256-gcm";

function encryptionKey() {
  if (!config.encryptionKey) {
    throw new Error("ENCRYPTION_KEY is not set, so saved API keys can't be encrypted or decrypted (openssl rand -base64 32)");
  }
  return config.encryptionKey;
}

// Returns base64 strings: { ciphertext, iv, authTag }. A fresh random 12-byte IV every time.
export function encryptSecret(plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

// Throws if the data was changed or was encrypted with another ENCRYPTION_KEY.
export function decryptSecret({ ciphertext, iv, authTag }) {
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(iv, "base64"), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(authTag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8");
}
