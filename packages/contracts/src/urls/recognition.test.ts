import { recognizeUrl } from "./recognition";
import { describe, expect, test } from "bun:test";

describe("URL recognition", () => {
  test("recognizes a GitHub pull request without claiming to know its private title", () => {
    expect(recognizeUrl("https://github.com/acme/work/pull/42?tab=files#diff")).toMatchObject({
      provider: "github",
      site: "GitHub",
      title: "acme/work · Pull request #42",
      hostname: "github.com",
      href: "https://github.com/acme/work/pull/42?tab=files#diff",
    });
  });

  test.each([
    ["https://docs.google.com/document/d/private/edit", "Google Docs", "Document"],
    ["https://docs.google.com/spreadsheets/d/private/edit", "Google Sheets", "Spreadsheet"],
    ["https://drive.google.com/file/d/private/view?usp=sharing", "Google Drive", "File"],
    ["https://drive.google.com/drive/u/0/folders/private?usp=drive_link", "Google Drive", "File"],
    ["https://drive.google.com/open?id=private", "Google Drive", "File"],
    ["https://youtu.be/abc", "YouTube", "Video"],
    ["https://meet.google.com/abc-defg-hij", "Google Meet", "Meeting"],
    ["https://acme.zoom.us/j/123?pwd=secret", "Zoom", "Meeting"],
  ])("recognizes %s", (url, site, title) => {
    expect(recognizeUrl(url)).toMatchObject({ site, title });
  });

  test("does not trust lookalike domains or arbitrary subdomains", () => {
    for (const url of [
      "https://github.com.evil.test/a/b",
      "https://evilgithub.com/a/b",
      "https://evil.github.com/a/b",
      "https://zoom.us.evil.test/j/123",
      "https://x.com.evil.test/user/status/123",
      "https://evilx.com/user",
      "https://evil.x.com/user",
      "https://reddit.com.evil.test/r/test",
      "https://evilreddit.com/r/test",
      "https://evil.reddit.com/r/test",
      "https://redd.it.evil.test/123",
      "https://amazon.ca.evil.test/dp/B0TEST1234",
      "https://evilamazon.com/dp/B0TEST1234",
      "https://evil.amazon.com/dp/B0TEST1234",
      "https://amazon.invalid/dp/B0TEST1234",
      "https://amzn.to.evil.test/shared",
    ]) {
      expect(recognizeUrl(url)?.provider).toBe("web");
    }
  });

  test.each(["amazon.ca", "www.amazon.com", "www.amazon.co.uk", "amazon.de", "amzn.to", "a.co"])(
    "recognizes Amazon links on %s without changing the destination",
    (host) => {
      const href = `https://${host}/dp/B0TEST1234?tag=shared#details`;
      expect(recognizeUrl(href)).toMatchObject({
        provider: "amazon",
        site: "Amazon",
        title: "Amazon",
        kind: "page",
        href,
      });
    },
  );

  test.each(["x.com", "www.x.com", "twitter.com", "www.twitter.com"])(
    "recognizes X links on %s",
    (host) => {
      const href = `https://${host}/user/status/123?s=20#reply`;
      expect(recognizeUrl(href)).toMatchObject({
        provider: "x",
        site: "X",
        title: "Post by @user",
        kind: "page",
        href,
      });
    },
  );

  test.each(["reddit.com", "www.reddit.com", "old.reddit.com", "redd.it"])(
    "recognizes Reddit links on %s",
    (host) => {
      const href = `https://${host}/r/test/comments/123?sort=new#comment`;
      expect(recognizeUrl(href)).toMatchObject({
        provider: "reddit",
        site: "Reddit",
        title: "Reddit",
        kind: "page",
        href,
      });
    },
  );

  test.each([
    "https://www.figma.com/design/abc/New-design",
    "https://notion.so/page",
    "https://workspace.notion.site/page",
    "https://linear.app/acme/issue/ENG-12/title",
    "https://www.loom.com/share/123",
  ])("treats removed brands as normal web links: %s", (href) => {
    expect(recognizeUrl(href)).toMatchObject({ provider: "web", kind: "page", href });
  });

  test("preserves signed destinations and does not expose query strings in titles", () => {
    const href = "https://example.org/file?signature=a%2Fb&token=secret#section";
    expect(recognizeUrl(href)).toMatchObject({ href, title: "example.org/file" });
  });

  test.each([
    "javascript:alert(1)",
    "data:text/html,hello",
    "file:///C:/secret",
    "https://user:password@example.org",
    "not a URL",
  ])("rejects unsafe or invalid destinations: %s", (url) => {
    expect(recognizeUrl(url)).toBeNull();
  });
});
