import { allowedMediaPermission } from "./media-policy.ts";
import { describe, expect, test } from "bun:test";

const rendererURL = "https://desktop.substrate.local";
const mainFrame = { isMainFrame: true, requestingUrl: `${rendererURL}/meetings` };

describe("media permissions", () => {
  test("allows video fullscreen only from the trusted main frame", () => {
    expect(allowedMediaPermission("fullscreen", mainFrame, rendererURL)).toBe(true);
    for (const details of [
      { ...mainFrame, isMainFrame: false },
      { ...mainFrame, requestingUrl: "https://attacker.example" },
      { ...mainFrame, requestingUrl: "https://desktop.substrate.local.attacker.example" },
      { ...mainFrame, requestingUrl: "bad url" },
      { isMainFrame: true },
    ])
      expect(allowedMediaPermission("fullscreen", details, rendererURL)).toBe(false);
  });

  test("allows only camera and microphone media types", () => {
    expect(
      allowedMediaPermission(
        "media",
        { ...mainFrame, mediaTypes: ["audio", "video"] },
        rendererURL,
      ),
    ).toBe(true);
    expect(allowedMediaPermission("media", { ...mainFrame, mediaType: "audio" }, rendererURL)).toBe(
      true,
    );
    for (const mediaTypes of [[], ["unknown"], ["video", "display"]])
      expect(allowedMediaPermission("media", { ...mainFrame, mediaTypes }, rendererURL)).toBe(
        false,
      );
  });

  test("denies subframes, foreign origins, malformed URLs and missing request context", () => {
    for (const details of [
      { ...mainFrame, isMainFrame: false },
      { ...mainFrame, requestingUrl: "https://attacker.example" },
      { ...mainFrame, requestingUrl: "https://desktop.substrate.local.attacker.example" },
      { ...mainFrame, requestingUrl: "bad url" },
      { isMainFrame: true },
    ])
      expect(
        allowedMediaPermission("media", { ...details, mediaTypes: ["video"] }, rendererURL),
      ).toBe(false);
  });

  test("screen selection does not broaden unrelated permissions", () => {
    expect(allowedMediaPermission("display-capture", mainFrame, rendererURL)).toBe(false);
    expect(allowedMediaPermission("display-capture", mainFrame, rendererURL, () => true)).toBe(
      true,
    );
    expect(allowedMediaPermission("clipboard-sanitized-write", mainFrame, rendererURL)).toBe(true);
    for (const permission of ["clipboard-read", "notifications", "unknown", "speaker-selection"])
      expect(allowedMediaPermission(permission, mainFrame, rendererURL)).toBe(false);
  });

  test("Electron 43 empty-media requests require a bounded display intent", () => {
    const request = { ...mainFrame, mediaTypes: [] };
    expect(allowedMediaPermission("media", request, rendererURL)).toBe(false);
    expect(allowedMediaPermission("media", request, rendererURL, () => true)).toBe(true);
    expect(
      allowedMediaPermission("media", { ...request, isMainFrame: false }, rendererURL, () => true),
    ).toBe(false);
    expect(
      allowedMediaPermission(
        "media",
        { ...request, requestingUrl: "https://attacker.example" },
        rendererURL,
        () => true,
      ),
    ).toBe(false);
    expect(
      allowedMediaPermission(
        "media",
        { ...mainFrame, mediaType: "unknown" },
        rendererURL,
        () => true,
      ),
    ).toBe(false);
  });
});
