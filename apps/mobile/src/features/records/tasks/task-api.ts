import type { contextSourceTask } from "@substrate/contracts/context/input";
import type { RecordAttachmentTarget } from "@substrate/contracts/files/attachments";
import { projectIcon } from "@substrate/contracts/files/pictures";
import { readResult } from "@substrate/contracts/http-result";

import { Platform } from "react-native";

import { prepareTaskDownload } from "./task-download";
import { safeTaskFilename } from "./task-file-helpers";
import { api, authenticatedFetch } from "@/api/client";
import { type UploadFile } from "@/api/files/uploads";
import { File } from "expo-file-system";
import { z } from "zod";

const recordAttachments = api.files.attachments.records[":entityId"];
const pictureResult = z.object({ url: projectIcon.unwrap() });
type NativeFileForm = FormData & {
  append(name: string, file: File, filename?: string): void;
};

function acceptsNativeFile(form: FormData): form is NativeFileForm {
  // Expo's fetch encoder accepts Expo File.bytes() on its patched React Native form.
  // This extension is not supported by a browser's multipart implementation.
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Platform API boundary: verify the native multipart implementation before using Expo's File extension.
  return Platform.OS !== "web" && "getParts" in form && typeof form.getParts === "function";
}

export const taskApi = {
  fromMessage: (json: z.input<typeof contextSourceTask>) =>
    readResult(api.context["source-tasks"].$post({ json })),
  attachments: ({ organizationId, entityId }: RecordAttachmentTarget, signal?: AbortSignal) =>
    readResult(
      recordAttachments.$get(
        { param: { entityId }, query: { organizationId } },
        { init: { signal } },
      ),
    ),
  attach: ({ organizationId, entityId }: RecordAttachmentTarget, attachmentFileIds: string[]) =>
    readResult(
      recordAttachments.$post({ param: { entityId }, json: { organizationId, attachmentFileIds } }),
    ),
  remove: ({ organizationId, entityId }: RecordAttachmentTarget, attachmentId: string) =>
    readResult(
      recordAttachments.$delete({ param: { entityId }, json: { organizationId, attachmentId } }),
    ),
  picture: async (organizationId: string, projectEntityId: string, picked: UploadFile) => {
    const form = new FormData();
    if (Platform.OS === "web") {
      if (!picked.file) throw new Error("Select the picture again.");
      form.append("file", picked.file, picked.name);
    } else {
      const file = new File(picked.uri);
      if (!file.exists) throw new Error("Select the picture again.");
      if (!acceptsNativeFile(form))
        throw new Error("Picture uploads are unavailable on this device.");
      form.append("file", file, picked.name);
    }
    form.append("organizationId", organizationId);
    form.append("projectEntityId", projectEntityId);
    const url = api.files.pictures[":purpose"].$url({ param: { purpose: "project-icon" } });
    const result = await readResult(authenticatedFetch(url, { method: "POST", body: form }));
    return pictureResult.parse(result);
  },
};

export async function saveRecordAttachment(
  { organizationId, entityId }: RecordAttachmentTarget,
  attachmentId: string,
  filename: string,
) {
  const save = await prepareTaskDownload(safeTaskFilename(filename));
  const response = await recordAttachments.content.$get({
    param: { entityId },
    query: { organizationId, attachmentId },
  });
  if (!response.ok) throw new Error("Could not download this attachment. Check your access.");
  await save(response);
}
