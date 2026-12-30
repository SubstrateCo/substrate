type UrlProvider =
  | "github"
  | "google"
  | "youtube"
  | "x"
  | "reddit"
  | "amazon"
  | "meet"
  | "zoom"
  | "teams"
  | "web";

export type LinkMetadata = {
  title: string | null;
  description?: string;
  siteName?: string;
  author?: string;
  authorUrl?: string;
  image?: string;
};

export type RecognizedUrl = {
  href: string;
  hostname: string;
  provider: UrlProvider;
  site: string;
  /** URL-derived label, not a fetched or verified page title. */
  title: string;
  kind: "page" | "document" | "issue" | "video" | "meeting";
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
  if (host === "docs.google.com") {
    if (path[0] === "document") return identify("google", "Google Docs", "Document", "document");
    if (path[0] === "spreadsheets")
      return identify("google", "Google Sheets", "Spreadsheet", "document");
    if (path[0] === "presentation")
      return identify("google", "Google Slides", "Presentation", "document");
  }
  if (host === "drive.google.com") return identify("google", "Google Drive", "File", "document");
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(host))
    return identify("youtube", "YouTube", "Video", "video");
  if (["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(host)) {
    let title = "X";
    if (path[1] === "status") title = `Post by @${path[0]}`;
    else if (path[0]) title = `@${path[0]} on X`;
    return identify("x", "X", title);
  }
  if (["reddit.com", "www.reddit.com", "old.reddit.com", "redd.it"].includes(host))
    return identify("reddit", "Reddit", "Reddit");
  if (
    /^(?:www\.)?amazon\.(?:com|ca|com\.mx|com\.br|co\.uk|de|fr|it|es|nl|com\.be|pl|se|ie|com\.au|co\.jp|in|sg|ae|sa|com\.tr|eg|co\.za)$/.test(
      host,
    ) ||
    host === "amzn.to" ||
    host === "a.co"
  )
    return identify("amazon", "Amazon", "Amazon");
  if (host === "meet.google.com") return identify("meet", "Google Meet", "Meeting", "meeting");
  if (host === "zoom.us" || host.endsWith(".zoom.us"))
    return identify("zoom", "Zoom", "Meeting", "meeting");
  if (host === "teams.microsoft.com" || host === "teams.live.com")
    return identify("teams", "Microsoft Teams", "Meeting", "meeting");
  return result;
}
