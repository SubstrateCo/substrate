import { cameraQuality } from "./camera-quality";
import { expect, test } from "bun:test";

test("filmstrip-only cameras use low quality and the staged camera uses high", () => {
  expect(cameraQuality("other", "focused", false, 900)).toBe("low");
  expect(cameraQuality("focused", "focused", false, 100)).toBe("high");
  expect(cameraQuality("focused", "focused", true, 900)).toBe("low");
});

test("grid cameras switch quality at 360 CSS pixels", () => {
  expect(cameraQuality("camera", null, false, 359)).toBe("low");
  expect(cameraQuality("camera", null, false, 360)).toBe("high");
  expect(cameraQuality("camera", null, false, 720)).toBe("high");
});
