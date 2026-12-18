const ignoredTags = new Set(["SCRIPT", "STYLE"]);
const blockTags = new Set([
  "P",
  "DIV",
  "UL",
  "OL",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TR",
  "BLOCKQUOTE",
]);

function extractText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const tag = node.nodeName;
  if (ignoredTags.has(tag)) return "";
  if (tag === "BR") return "\n";
  let text = tag === "LI" ? "\n• " : "";
  for (const child of node.childNodes) text += extractText(child);
  if (blockTags.has(tag)) text += "\n";
  return text;
}

export function plainTextDescription(value: string | null | undefined) {
  if (!value) return "";
  const doc = new DOMParser().parseFromString(value.replace(/\r\n?/g, "\n"), "text/html");
  return extractText(doc.body)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
