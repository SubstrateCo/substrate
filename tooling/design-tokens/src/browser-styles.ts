function sharedStyles(css: string): string {
  return css
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*@import\s+["']\.\/[^"']+["'];/gm, "")
    .replace(/^\s*@source\s+[^;]+;/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function checkBrowserStyles(webCss: string, adminCss: string | undefined): void {
  if (adminCss === undefined || sharedStyles(webCss) !== sharedStyles(adminCss)) {
    throw new Error(
      "Admin design style drift: apps/admin/src/components/styles.css. Copy the shared styles from apps/web/src/components/styles.css; keep app-specific imports and source paths local.",
    );
  }
}
