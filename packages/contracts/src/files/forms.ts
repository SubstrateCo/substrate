import { fileEntryName } from "./library.ts";
import { z } from "zod";

export const fileNameFormSchema = z.object({ name: fileEntryName });
