import type { Fetch } from "./transport";
import { fetch } from "expo/fetch";

/** JSON and text bodies, which the copy must keep as UTF-8 text. */
const textual = /^(?:text\/|application\/(?:[\w.+-]+\+)?json)/i;

/** Expo's native request layer rejects redirects before a second request is sent. */
export const nativeFetch: Fetch = async (input, init) => {
  const response = await fetch(input, { ...init, redirect: "error" });
  const noBody = [204, 205, 304].includes(response.status);
  // React Native's Response reads an ArrayBuffer body back one byte per character, which breaks
  // every non-ASCII character. Expo's fetch decodes text as UTF-8; binary bodies stay bytes.
  let body: string | ArrayBuffer | null = null;
  if (!noBody)
    body = textual.test(response.headers.get("content-type") ?? "")
      ? await response.text()
      : await response.arrayBuffer();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};
