import { releaseHighlightsSchema } from "../packages/contracts/src/desktop/release-notes.ts";

export function releaseNotesBody(notes: string) {
  if (!notes.trim()) return "";
  if (notes.length > 20_000)
    throw new Error("Release highlights must be at most 20,000 characters.");
  const highlights = releaseHighlightsSchema.parse(JSON.parse(notes));
  if (!highlights.length) return "";
  // Keep user text from closing the metadata comment. GitHub gets readable notes below it.
  const metadata = JSON.stringify(highlights).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
  const body = highlights
    .map(({ title, description, media }) => {
      let preview = "";
      if (media?.type === "image") preview = `\n\n![${media.alt ?? title}](${media.src})`;
      if (media?.type === "video") preview = `\n\n${media.src}`;
      return `## ${title}\n\n${description}${preview}`;
    })
    .join("\n\n");
  return `<!-- substrate:release-notes\n${metadata}\n-->\n\n${body}\n\n`;
}

if (import.meta.main) {
  const path = process.env.RELEASE_NOTES_FILE;
  if (!path) throw new Error("RELEASE_NOTES_FILE is required.");
  await Bun.write(path, releaseNotesBody(process.env.RELEASE_NOTES ?? ""));
}
