import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { pictureApi } from "@/api/files/pictures";
import { setProjectPicture, uploadProjectPicture } from "@/api/tasks/requests";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets } from "@/queries/targets";

type PictureTarget =
  | { kind: "avatar" }
  | { kind: "organization-logo"; organizationId: string }
  | { kind: "project"; organizationId: string; projectEntityId: string };

interface PictureUpload {
  file: File;
  signal?: AbortSignal;
  onCommit?: () => void;
}

function pictureTargets(target: PictureTarget) {
  switch (target.kind) {
    case "avatar":
      return [{ queryKey: queryKeys.session }];
    case "organization-logo":
      return [
        { queryKey: queryKeys.organizations },
        { queryKey: queryKeys.organizationDetail(target.organizationId) },
      ];
    case "project":
      return [
        { queryKey: queryKeys.project(target.organizationId, target.projectEntityId) },
        { queryKey: queryKeys.projects(target.organizationId) },
      ];
  }
}

export function pictureMutationOptions(
  queryClient: QueryClient,
  target: PictureTarget,
  pictures = pictureApi,
  reloadRouteContext: () => Promise<void> = async () => {},
) {
  const onSettled = async () => {
    await invalidateTargets(queryClient, pictureTargets(target));
    if (target.kind === "avatar") await reloadRouteContext();
  };
  return {
    refresh: onSettled,
    upload: mutationOptions({
      mutationFn: async ({ file, signal, onCommit }: PictureUpload) => {
        if (target.kind === "project")
          return uploadProjectPicture(
            target.organizationId,
            target.projectEntityId,
            file,
            signal,
            onCommit,
          );
        return pictures.uploadPicture(
          file,
          target.kind,
          signal,
          onCommit,
          target.kind === "avatar" ? undefined : target.organizationId,
        );
      },
      onSettled,
    }),
    remove: mutationOptions({
      meta: { errorMessage: "We couldn’t remove this picture. Please try again." },
      mutationFn: async () =>
        target.kind === "project"
          ? setProjectPicture(target.organizationId, target.projectEntityId, null)
          : pictures.removePicture(
              target.kind,
              target.kind === "avatar" ? undefined : target.organizationId,
            ),
      onSettled,
    }),
  };
}

export function usePictureMutations(target: PictureTarget) {
  const router = useRouter();
  const options = pictureMutationOptions(useQueryClient(), target, pictureApi, () =>
    router.invalidate(),
  );
  return {
    upload: useMutation(options.upload),
    remove: useMutation(options.remove),
    refresh: options.refresh,
  };
}
