import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

type Purpose = "credential" | "grant" | "state";

function keyMaterial(value: string | undefined) {
  const key = Buffer.from(value ?? "", "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new Error("MCP encryption key unavailable");
  }
  const id = createHash("sha256").update(key).digest("hex").slice(0, 24);
  return { id, key };
}

function context(organizationId: string, connectionId: string, purpose: Purpose) {
  return Buffer.from(JSON.stringify(["mcp-v1", organizationId, connectionId, purpose]));
}

export function sealSecret(
  organizationId: string,
  connectionId: string,
  purpose: Purpose,
  plaintext: string,
) {
  const { key, id } = keyMaterial(process.env.MCP_ENCRYPTION_KEY);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(context(organizationId, connectionId, purpose));
  const body = Buffer.concat([
    nonce,
    cipher.update(plaintext, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return `v1.${id}.${body.toString("base64url")}`;
}

export function openSecret(
  organizationId: string,
  connectionId: string,
  purpose: Purpose,
  ciphertext: string,
) {
  const active = keyMaterial(process.env.MCP_ENCRYPTION_KEY);
  try {
    const [version, id, encoded, ...extra] = ciphertext.split(".");
    if (version !== "v1" || !encoded || extra.length) throw new Error();
    const selected =
      id === active.id ? active : keyMaterial(process.env.MCP_PREVIOUS_ENCRYPTION_KEY);
    const body = Buffer.from(encoded, "base64url");
    if (selected.id !== id || body.length < 28 || body.toString("base64url") !== encoded)
      throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", selected.key, body.subarray(0, 12));
    decipher.setAAD(context(organizationId, connectionId, purpose));
    decipher.setAuthTag(body.subarray(-16));
    return Buffer.concat([decipher.update(body.subarray(12, -16)), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    throw new Error("MCP credential unavailable");
  }
}
