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
    ["https://www.figma.com/design/abc/New-design", "Figma", "Design"],
    ["https://linear.app/acme/issue/ENG-12/title", "Linear", "ENG-12"],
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
    ]) {
      expect(recognizeUrl(url)?.provider).toBe("web");
    }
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
