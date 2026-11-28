import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Chiffrement des secrets saisis dans la tour (table AppSecret). AES-256-GCM : un secret modifié dans la base
 * est refusé au lieu d'être lu de travers. La clé est dérivée de TOKEN_SECRET, qui reste dans hPanel :
 * une copie de la base (sauvegarde) ne suffit donc pas à lire la clé Firebase.
 */
const keyFrom = (secret: string) => createHash("sha256").update(`clicab:app-secret:v1:${secret}`).digest();

export function seal(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** Renvoie null si le secret a été chiffré avec un autre TOKEN_SECRET ou abîmé. */
export function open(sealed: string, secret: string): string | null {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !data) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
