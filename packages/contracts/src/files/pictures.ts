import type { PictureObjectKey } from "./object-keys.ts";
import { z } from "zod";

const pictureKind = z.enum(["avatar", "organization-logo", "project-icon"]);
export type PictureKind = z.infer<typeof pictureKind>;
export const pictureKindParam = z.object({ purpose: pictureKind });
export const pictureOwnerParam = z
  .object({ purpose: pictureKind, owner: z.string().min(1) })
  .refine(({ purpose, owner }) => purpose !== "project-icon" || z.uuid().safeParse(owner).success);
/** An upload's cache-buster, not a stored version. Old URLs read the owner's current picture. */
export const pictureVersionQuery = z.object({ v: z.string().min(1).optional() });
export const pictureUploadInput = z.object({
  file: z.instanceof(File),
  organizationId: z.string().min(1).optional(),
  projectEntityId: z.uuid().optional(),
});
export type PictureUploadInput = z.infer<typeof pictureUploadInput>;

export const projectIcon = z
  .string()
  .regex(
    /^\/api\/v1\/files\/pictures\/project-icon\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\?v=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  )
  .nullable();

/** Where object storage keeps a picture. Each owner has one picture of each kind. */
export function pictureObjectKey(purpose: PictureKind, owner: string): PictureObjectKey {
  return `pictures/${purpose}/${encodeURIComponent(owner)}.webp`;
}

export function profilePicturePath(purpose: PictureKind, owner: string) {
  return `/api/v1/files/pictures/${purpose}/${encodeURIComponent(owner)}`;
}

export const managedPicture = z
  .string()
  .regex(
    /^\/api\/v1\/files\/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/content|pictures\/(?:avatar|organization-logo)\/[A-Za-z0-9%_.~-]+\?v=[0-9a-f-]{36})$/,
  )
  .nullable();
