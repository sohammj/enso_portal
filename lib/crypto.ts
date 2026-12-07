import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
function key() {
  const value = process.env.CLINICAL_ENCRYPTION_KEY;
  if (!value) throw Error("Encryption is not configured");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw Error("Invalid encryption configuration");
  return key;
}
export function seal(value: unknown, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: ciphertext.toString("base64"),
  };
}
export function unseal<T>(value: unknown, context: string): T {
  const box = value as ReturnType<typeof seal>;
  if (box.v !== 1) throw Error("Unsupported encryption version");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    key(),
    Buffer.from(box.iv, "base64"),
  );
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(Buffer.from(box.tag, "base64"));
  return JSON.parse(
    Buffer.concat([
      cipher.update(Buffer.from(box.data, "base64")),
      cipher.final(),
    ]).toString("utf8"),
  ) as T;
}
