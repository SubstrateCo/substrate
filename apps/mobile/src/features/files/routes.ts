import type { FilesView } from "./queries";
import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";
import { z } from "zod";

/** Folders and files push onto the Files stack, so each gets the drill-in and swipe-back. */
export const filesHref = {
  folder: (folderId: string, view: FilesView = "all") =>
    view === "all" ? `/files/folder/${folderId}` : `/files/folder/${folderId}?view=${view}`,
  file: (fileId: string) => `/files/file/${fileId}`,
};

export const openFolder = (folderId: string, view?: FilesView) =>
  router.push(asHref(filesHref.folder(folderId, view)));
export const openFile = (fileId: string) => router.push(asHref(filesHref.file(fileId)));

const filesView = z.enum(["all", "mine", "shared"]).catch("all");

/** The view a folder route names, or All files for anything else. */
export function filesViewParam(value: string | undefined): FilesView {
  return filesView.parse(value);
}
