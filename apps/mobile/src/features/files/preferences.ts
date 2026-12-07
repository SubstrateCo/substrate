import { defineDevicePreference } from "@/features/preferences/device-preference";
import { z } from "zod";

/** List or thumbnails, kept on this device under the web's key. */
export const filesLayout = defineDevicePreference<"list" | "grid">("substrate:files:layout", {
  schema: z.enum(["list", "grid"]),
  fallback: "list",
});
