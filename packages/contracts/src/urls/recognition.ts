export type UrlProvider =
  | "github"
  | "figma"
  | "google"
  | "notion"
  | "linear"
  | "youtube"
  | "loom"
  | "meet"
  | "zoom"
  | "teams"
  | "web";

export type RecognizedUrl = {
  href: string;
  hostname: string;
  provider: UrlProvider;
  site: string;
  /** URL-derived label, not a fetched or verified page title. */
  title: string;
  kind: "page" | "document" | "design" | "issue" | "video" | "meeting";
};

/** Recognition never fetches a URL or changes the destination's query or fragment. */
export function recognizeUrl(href: string): RecognizedUrl | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);
  const result: RecognizedUrl = {
    href,
    hostname: host,
    provider: "web",
    site: host,
    title: `${host}${url.pathname === "/" ? "" : url.pathname}`,
    kind: "page",
  };
  const identify = (
    provider: UrlProvider,
    site: string,
    title: string,
    kind: RecognizedUrl["kind"] = "page",
  ) => ({ ...result, provider, site, title, kind });
  if (host === "github.com" || host === "www.github.com") {
    const repo = path.slice(0, 2).join("/");
    if (repo && /^(issues|pull)$/.test(path[2] ?? "") && /^\d+$/.test(path[3] ?? ""))
      return identify(
        "github",
        "GitHub",
        `${repo} · ${path[2] === "pull" ? "Pull request" : "Issue"} #${path[3]}`,
        "issue",
      );
    return identify("github", "GitHub", repo || "GitHub");
  }
  if (host === "figma.com" || host === "www.figma.com")
    return identify("figma", "Figma", "Design", "design");
  if (host === "docs.google.com") {
    if (path[0] === "document") return identify("google", "Google Docs", "Document", "document");
    if (path[0] === "spreadsheets")
      return identify("google", "Google Sheets", "Spreadsheet", "document");
    if (path[0] === "presentation")
      return identify("google", "Google Slides", "Presentation", "document");
  }
  if (host === "drive.google.com") return identify("google", "Google Drive", "File", "document");
  if (host === "notion.so" || host.endsWith(".notion.so") || host.endsWith(".notion.site"))
    return identify("notion", "Notion", "Page", "document");
  if (host === "linear.app")
    return identify(
      "linear",
      "Linear",
      path[1] === "issue" && path[2] ? path[2] : "Issue",
      "issue",
    );
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(host))
    return identify("youtube", "YouTube", "Video", "video");
  if (host === "loom.com" || host === "www.loom.com")
    return identify("loom", "Loom", "Video", "video");
  if (host === "meet.google.com") return identify("meet", "Google Meet", "Meeting", "meeting");
  if (host === "zoom.us" || host.endsWith(".zoom.us"))
    return identify("zoom", "Zoom", "Meeting", "meeting");
  if (host === "teams.microsoft.com" || host === "teams.live.com")
    return identify("teams", "Microsoft Teams", "Meeting", "meeting");
  return result;
}
