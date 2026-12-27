import { deviceEvent, type DeviceEvent } from "@substrate/contracts/device-api";

import { DeviceClientError } from "./errors";

/** Handles split UTF-8, CRLF and multiline data without putting credentials in a URL. */
export async function* decodeDeviceEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<DeviceEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let eventSize = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      if (buffer.length + eventSize > 1_048_576)
        throw new DeviceClientError({
          code: "protocol",
          message: "The device sent an oversized event.",
        });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line === "") {
          if (data.length) {
            let event: DeviceEvent;
            try {
              event = deviceEvent.parse(JSON.parse(data.join("\n")));
            } catch {
              throw new DeviceClientError({
                code: "protocol",
                message: "The device sent an invalid event.",
              });
            }
            yield event;
          }
          data = [];
          eventSize = 0;
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /, ""));
          eventSize += line.length;
        }
      }
      if (chunk.done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
