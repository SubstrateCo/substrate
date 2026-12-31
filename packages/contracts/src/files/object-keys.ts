import type { PictureKind } from "./pictures.ts";

export type TemporaryObjectKey = `temporary/${string}`;
export type FinalObjectKey = `objects/${string}`;
export type PreviewObjectKey = `previews/${string}.webp`;
export type PictureObjectKey = `pictures/${PictureKind}/${string}.webp`;
export type StorageObjectKey =
  | TemporaryObjectKey
  | FinalObjectKey
  | PreviewObjectKey
  | PictureObjectKey;
