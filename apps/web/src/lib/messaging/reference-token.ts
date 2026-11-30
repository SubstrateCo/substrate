export function referenceKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

export function plainReferenceText(text: string): string {
  return text.replace(/@\[[^\]]+\]/g, "[Reference]");
}
