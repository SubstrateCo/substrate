import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import { imagePreviewType } from "@substrate/contracts/files/media";
import { interfaceCatalog } from "@substrate/contracts/interfaces/catalog";
import { methods } from "@substrate/contracts/interfaces/ipc";

import { interfaceRequestBytes } from "./web-fetch.ts";

/** Image requests carry no renderer cookies, authorization headers or referrer. */
export async function interfaceImageFetch(hosts: readonly string[], url: string) {
  if (!interfaceCatalog.Image.props.shape.source.safeParse({ url }).success)
    throw new Error("This image URL is not allowed.");
  const response = await interfaceRequestBytes(
    hosts,
    { url, method: "GET", headers: {} },
    MAX_FILE_BYTES,
  );
  const contentType = imagePreviewType(
    response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase(),
  );
  if (!response.ok || !contentType) throw new Error("Image unavailable.");
  return methods.image.output.parse({ base64: response.body.toString("base64"), contentType });
}
