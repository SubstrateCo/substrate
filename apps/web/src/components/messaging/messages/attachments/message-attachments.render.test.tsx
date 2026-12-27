import "@/components/test-support";
import type { Attachment } from "@substrate/contracts/files/attachments";

import { MessageAttachments } from "./message-attachments";
import { clearRememberedImageSizes } from "@/components/attachments/image-viewer-helpers";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(() => {
  cleanup();
  clearRememberedImageSizes();
});

const attachments: Attachment[] = [
  {
    id: "img-1",
    fileId: "file-1",
    filename: "wide.png",
    contentType: "image/png",
    size: 1000,
    position: 0,
  },
  {
    id: "img-2",
    fileId: "file-2",
    filename: "tall.png",
    contentType: "image/png",
    size: 1000,
    position: 1,
  },
];

function renderAttachments() {
  return render(
    <TooltipProvider>
      <MessageAttachments
        attachments={attachments}
        href={(attachment) => `/files/${attachment.id}`}
        playbackHref={(attachment) => `/files/${attachment.id}/play`}
        previewHref={(attachment) => `/files/${attachment.id}/preview`}
        loadTextPreview={async () => ({ text: "", truncated: false })}
      />
    </TooltipProvider>,
  );
}

test("mosaic recalculates each image on its first measurement without a parent rerender", () => {
  const view = renderAttachments();
  const [wide, tall] = view.getAllByRole("img");
  const items = view.container.querySelectorAll("li");
  expect(items[0]?.style.getPropertyValue("--mosaic-grow")).toBe("1");
  expect(items[0]?.style.getPropertyValue("--mosaic-basis")).toBe("96px");
  expect(items[1]?.style.getPropertyValue("--mosaic-grow")).toBe("1");
  expect(items[1]?.style.getPropertyValue("--mosaic-basis")).toBe("96px");

  Object.defineProperty(wide, "naturalWidth", { value: 800, configurable: true });
  Object.defineProperty(wide, "naturalHeight", { value: 400, configurable: true });
  fireEvent.load(wide!);
  expect(items[0]?.style.getPropertyValue("--mosaic-grow")).toBe("2");
  expect(items[0]?.style.getPropertyValue("--mosaic-basis")).toBe("192px");
  expect(items[1]?.style.getPropertyValue("--mosaic-grow")).toBe("1");

  Object.defineProperty(tall, "naturalWidth", { value: 300, configurable: true });
  Object.defineProperty(tall, "naturalHeight", { value: 600, configurable: true });
  fireEvent.load(tall!);
  expect(items[1]?.style.getPropertyValue("--mosaic-grow")).toBe("0.5");
  expect(items[1]?.style.getPropertyValue("--mosaic-basis")).toBe("48px");
  expect(view.container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
});

test("layout budget: revisiting cached mosaic images paints immediately with exact aspect basis and zero skeletons", () => {
  const first = renderAttachments();
  const [wide, tall] = first.getAllByRole("img");
  Object.defineProperty(wide, "naturalWidth", { value: 800, configurable: true });
  Object.defineProperty(wide, "naturalHeight", { value: 400, configurable: true });
  Object.defineProperty(tall, "naturalWidth", { value: 300, configurable: true });
  Object.defineProperty(tall, "naturalHeight", { value: 600, configurable: true });
  fireEvent.load(wide!);
  fireEvent.load(tall!);
  first.unmount();

  const second = renderAttachments();
  expect(second.container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
  const items = second.container.querySelectorAll("li");
  expect(items[0]?.style.getPropertyValue("--mosaic-grow")).toBe("2");
  expect(items[0]?.style.getPropertyValue("--mosaic-basis")).toBe("192px");
  expect(items[1]?.style.getPropertyValue("--mosaic-grow")).toBe("0.5");
  expect(items[1]?.style.getPropertyValue("--mosaic-basis")).toBe("48px");
  for (const image of second.getAllByRole("img")) {
    expect(image.getAttribute("loading")).toBe("eager");
    expect(image.getAttribute("decoding")).toBe("sync");
  }
});
