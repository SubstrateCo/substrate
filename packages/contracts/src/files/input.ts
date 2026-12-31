import type { BillingState } from "../billing/billing.ts";
import { z } from "zod";

/** In-memory operations (pictures, previews and agent transfers). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_AGENT_UPLOAD_FILES = 20;
export const MAX_AGENT_UPLOAD_BODY_BYTES =
  MAX_AGENT_UPLOAD_FILES * 4 * Math.ceil(MAX_FILE_BYTES / 3) + 16 * 1024;
export const MAX_UPLOAD_BYTES = 1024 ** 3;
export function uploadLimit(state: BillingState) {
  switch (state) {
    case "trial":
      return { bytes: 100 * 1024 ** 2, label: "100 MiB" };
    case "active":
    case "past_due":
    case "complimentary":
      return { bytes: MAX_UPLOAD_BYTES, label: "1 GiB" };
    case "locked":
    case "deletion_due":
      return { bytes: 0, label: "0 bytes" };
  }
}
/** Each member adds this much to the organization's pooled file storage. */
export const STORAGE_BYTES_PER_MEMBER = 10 * 1024 ** 3;
export const filePurpose = z.enum(["file", "avatar", "organization-logo"]);
export const createUploadInput = z
  .object({
    purpose: filePurpose,
    expectedScope: z
      .object({ userId: z.string().min(1), organizationId: z.string().min(1) })
      .optional(),
    filename: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .refine((name) =>
        name
          .split("")
          .every(
            (character) =>
              character.charCodeAt(0) >= 32 &&
              character.charCodeAt(0) !== 127 &&
              character !== "/" &&
              character !== "\\",
          ),
      ),
    contentType: z
      .string()
      .max(127)
      .regex(/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/),
    size: z.number().int().positive().max(MAX_UPLOAD_BYTES),
  })
  .strict()
  .refine((input) => input.purpose === "file" || input.size <= MAX_FILE_BYTES, {
    message: "Use a picture up to 5 MB.",
  })
  .refine(
    (input) =>
      input.purpose === "file" ||
      ["image/jpeg", "image/png", "image/webp"].includes(input.contentType),
    { message: "Use a JPEG, PNG, or WebP image." },
  );
export const uploadIdParam = z.object({ id: z.uuid() });
export type FilePurpose = z.infer<typeof filePurpose>;
export type CreateUploadInput = z.infer<typeof createUploadInput>;
export interface UploadTicket {
  uploadId: string;
  uploadUrl: string;
  headers: Record<string, string>;
}
export interface CompletedUpload {
  fileId: string;
}
/** Bytes of the organization's stored files, and its pooled quota. */
export interface StorageUsage {
  usedBytes: number;
  quotaBytes: number;
}
/** Private file ownership. This shape alone does not establish access. */
export interface StorageScope {
  userId: string;
  organizationId: string | null;
}
