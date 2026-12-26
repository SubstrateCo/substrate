import type { PictureUploadInput } from "@substrate/contracts/files/pictures";
import { readResult } from "@substrate/contracts/http-result";

import { api, type Api } from "../client";
import { authClient } from "@/api/auth/client";
import { unwrap } from "@/api/auth/result";

export type PictureTarget =
  | { kind: "avatar" }
  | { kind: "organization-logo"; organizationId: string }
  | { kind: "project-icon"; organizationId: string; projectEntityId: string };

type ProfilePictureTarget = Exclude<PictureTarget, { kind: "project-icon" }>;
type PictureAuthClient = Pick<typeof authClient, "updateUser"> & {
  organization: Pick<typeof authClient.organization, "update">;
};

export function uploadPictureBytes(
  file: File,
  target: PictureTarget,
  signal?: AbortSignal,
  http: Api = api,
) {
  const form: PictureUploadInput = { file };
  if (target.kind !== "avatar") form.organizationId = target.organizationId;
  if (target.kind === "project-icon") form.projectEntityId = target.projectEntityId;
  return readResult(
    http.files.pictures[":purpose"].$post(
      { param: { purpose: target.kind }, form },
      { init: { signal } },
    ),
  );
}

export function createPictureApi(client: PictureAuthClient, http: Api = api) {
  const savePicture = async (target: ProfilePictureTarget, url: string | null) =>
    target.kind === "avatar"
      ? unwrap(await client.updateUser({ image: url }))
      : unwrap(
          await client.organization.update({
            organizationId: target.organizationId,
            data: { logo: url },
          }),
        );

  async function uploadPicture(
    file: File,
    target: ProfilePictureTarget,
    uploadSignal?: AbortSignal,
    onCommit?: () => void,
  ) {
    const { url } = await uploadPictureBytes(file, target, uploadSignal, http);
    uploadSignal?.throwIfAborted();
    onCommit?.();
    return savePicture(target, url);
  }

  const removePicture = (target: ProfilePictureTarget) => savePicture(target, null);
  return { uploadPicture, removePicture };
}

export const pictureApi = createPictureApi(authClient);
