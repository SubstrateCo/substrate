import { readResult } from "@substrate/contracts/http-result";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Platform } from "react-native";

import { authClient } from "@/api/auth-client";
import { api, authenticatedFetch } from "@/api/client";
import { useAuth } from "@/auth/provider";
import { authResult } from "@/features/auth/result";
import { organizationDetailKey } from "@/features/organizations/use-organization-settings";
import { accountKeys } from "@/features/organizations/use-workspace-selection";
import { File } from "expo-file-system";

export type PictureKind = "avatar" | "organization-logo";

/** A picture the person chose, already cropped square by the system picker. */
export type PickedPicture = { uri: string; mimeType: string; file?: globalThis.File };

async function uploadBytes(picture: PickedPicture, purpose: PictureKind, organizationId?: string) {
  const form = new FormData();
  const body = Platform.OS === "web" && picture.file ? picture.file : new File(picture.uri);
  // SAFETY: Expo's file is a Blob that its native fetch streams; the DOM typings name only `Blob`.
  form.append("file", body as Blob, `${purpose}.${picture.mimeType.split("/")[1] ?? "jpg"}`);
  if (purpose !== "avatar" && organizationId) form.append("organizationId", organizationId);
  const url = api.files.pictures[":purpose"].$url({ param: { purpose } });
  return readResult<{ url: string }>(authenticatedFetch(url, { method: "POST", body: form }));
}

async function savePicture(purpose: PictureKind, url: string | null, organizationId?: string) {
  if (purpose === "avatar") return authResult(await authClient.updateUser({ image: url }));
  return authResult(await authClient.organization.update({ organizationId, data: { logo: url } }));
}

/** Reads the session again so every view shows the new name or picture, without a sign-in reset. */
export async function refreshSessionUser() {
  const fresh = await authClient.getSession({ query: { disableCookieCache: true } });
  if (fresh.data) authClient.hydrateSession(fresh.data);
}

/**
 * Uploads or removes the person's picture or a workspace logo, then refreshes what shows it: the
 * session for a picture, the workspace list for a logo.
 */
export function usePictureMutations(purpose: PictureKind, organizationId?: string) {
  const { session } = useAuth();
  const client = useQueryClient();
  const settle = async () => {
    if (purpose === "avatar") await refreshSessionUser();
    else {
      const userId = session?.user.id ?? "";
      await Promise.all([
        client.invalidateQueries({ queryKey: accountKeys.organizations(userId) }),
        client.invalidateQueries({
          queryKey: organizationDetailKey({ userId, organizationId: organizationId ?? "" }),
        }),
      ]);
    }
  };
  const upload = useMutation({
    mutationFn: async (picture: PickedPicture) => {
      const { url } = await uploadBytes(picture, purpose, organizationId);
      return savePicture(purpose, url, organizationId);
    },
    onSuccess: settle,
  });
  const remove = useMutation({
    mutationFn: () => savePicture(purpose, null, organizationId),
    onSuccess: settle,
  });
  return { upload, remove };
}
