import { QueryClient } from "@tanstack/react-query";

import type { getLinkTitles } from "@/api/links/metadata";
import { createLinkTitleBatcher, linkTitleOptions } from "@/queries/links/titles";
import { expect, test } from "bun:test";

function setup() {
  const requests: string[][] = [];
  const load: typeof getLinkTitles = async ({ data }) => {
    requests.push(data.hrefs);
    return {
      titles: data.hrefs.map((href) =>
        href.endsWith("/limited") ? { href, limited: true as const } : { href, title: `T ${href}` },
      ),
    };
  };
  const batch = createLinkTitleBatcher(load);
  const client = new QueryClient();
  const fetch = (href: string) =>
    client.query(linkTitleOptions("org", href, batch)).then(
      (title) => title,
      () => "failed",
    );
  return { requests, fetch };
}

test("links shown together load their titles in one request per 32 links", async () => {
  const { requests, fetch } = setup();
  const hrefs = Array.from({ length: 40 }, (_, index) => `https://example.com/${index}`);
  // Before: one request per link, 40 here.
  const titles = await Promise.all(hrefs.map(fetch));
  expect(requests.map((batch) => batch.length)).toEqual([32, 8]);
  expect(titles).toEqual(hrefs.map((href) => `T ${href}`));
  // Loaded titles are reused: showing the links again sends nothing.
  await Promise.all(hrefs.map(fetch));
  expect(requests).toHaveLength(2);
});

test("sections of one page share a title, and a limited link fails only its own query", async () => {
  const { requests, fetch } = setup();
  const titles = await Promise.all(
    ["https://example.com/a#one", "https://example.com/a#two", "https://example.com/limited"].map(
      fetch,
    ),
  );
  expect(requests).toEqual([["https://example.com/a", "https://example.com/limited"]]);
  expect(titles).toEqual(["T https://example.com/a", "T https://example.com/a", "failed"]);
});
