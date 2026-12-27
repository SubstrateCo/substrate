const pictureTypes = ["image/jpeg", "image/png", "image/webp"];
export const pictureAccept = pictureTypes.join(",");
const pictureMaxSize = 5 * 1024 * 1024;

export function validateFiles(files: File[]): string | null {
  if (files.length > 1) return "Choose one file at a time.";
  for (const file of files) {
    if (file.size > pictureMaxSize) return "Each file must be 5 MB or smaller.";
    if (!pictureTypes.includes(file.type)) {
      return "This file type is not supported.";
    }
  }
  return null;
}

export async function validatePicture(file: File): Promise<string | null> {
  const error = validateFiles([file]);
  if (error) return error;
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  let matches: boolean;
  if (file.type === "image/png") matches = png.every((byte, index) => bytes[index] === byte);
  else if (file.type === "image/jpeg")
    matches = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  else
    matches =
      bytes.length === 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return matches
    ? null
    : "This image could not be opened. Choose a valid JPEG, PNG, or WebP image.";
}
