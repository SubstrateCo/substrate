import { createHash, randomBytes } from "node:crypto";

export const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
export const nonce = () => randomBytes(32).toString("base64url");
