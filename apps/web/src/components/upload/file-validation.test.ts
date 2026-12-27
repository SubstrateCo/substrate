import { validateFiles, validatePicture } from "./file-validation";
import { expect, test } from "bun:test";

test("picture validation accepts the size boundary and rejects oversized or unsupported sources", () => {
  const pictureMaxSize = 5 * 1024 * 1024;
  expect(
    validateFiles([new File([new Uint8Array(pictureMaxSize)], "photo.png", { type: "image/png" })]),
  ).toBeNull();
  expect(
    validateFiles([
      new File([new Uint8Array(pictureMaxSize + 1)], "photo.png", { type: "image/png" }),
    ]),
  ).toBe("Each file must be 5 MB or smaller.");
  expect(validateFiles([new File(["svg"], "photo.svg", { type: "image/svg+xml" })])).toBe(
    "This file type is not supported.",
  );
});

test("picture validation accepts only one JPEG, PNG, or WebP source", () => {
  for (const type of ["image/jpeg", "image/png", "image/webp"]) {
    expect(validateFiles([new File(["bytes"], "photo", { type })])).toBeNull();
  }
  const file = new File(["bytes"], "photo.png", { type: "image/png" });
  expect(validateFiles([file, file])).toBe("Choose one file at a time.");
});

test("a picture extension without a supported MIME type is not accepted", () => {
  expect(validateFiles([new File(["bytes"], "photo.png")])).toBe(
    "This file type is not supported.",
  );
});

test("picture signatures reject renamed unsupported content before decoding", async () => {
  expect(await validatePicture(new File(["GIF89a"], "fake.png", { type: "image/png" }))).toContain(
    "could not be opened",
  );
  expect(
    await validatePicture(
      new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "picture.png", {
        type: "image/png",
      }),
    ),
  ).toBeNull();
  expect(
    await validatePicture(
      new File([new Uint8Array([255, 216, 255])], "picture.jpg", { type: "image/jpeg" }),
    ),
  ).toBeNull();
  expect(
    await validatePicture(new File(["RIFF0000WEBP"], "picture.webp", { type: "image/webp" })),
  ).toBeNull();
});
