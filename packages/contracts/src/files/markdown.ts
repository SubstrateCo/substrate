export function isMarkdownFile(contentType: string | null | undefined, filename?: string) {
  const type = contentType?.split(";")[0]?.trim().toLowerCase();
  return (
    type === "text/markdown" ||
    type === "text/x-markdown" ||
    ((!type || type === "text/plain" || type === "application/octet-stream") &&
      /\.(md|markdown)$/i.test(filename ?? ""))
  );
}
