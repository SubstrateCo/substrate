import { mediaQueryMatches, subscribeMediaQuery } from "./use-media-query";
import { afterEach, expect, test } from "bun:test";

const realMatchMedia = globalThis.matchMedia;
afterEach(() => {
  globalThis.matchMedia = realMatchMedia;
});

class FakeMediaQueryList extends EventTarget implements MediaQueryList {
  matches = false;
  onchange = null;
  listeners = 0;
  constructor(readonly media: string) {
    super();
  }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) {
    this.listeners++;
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) {
    this.listeners--;
    super.removeEventListener(...args);
  }
  addListener() {}
  removeListener() {}
  change(matches: boolean) {
    this.matches = matches;
    this.dispatchEvent(new Event("change"));
  }
}

function fakeMatchMedia() {
  const created: FakeMediaQueryList[] = [];
  globalThis.matchMedia = (query: string) => {
    const list = new FakeMediaQueryList(query);
    created.push(list);
    return list;
  };
  return created;
}

test("a list of rows reading one query shares one media list and one listener", () => {
  const created = fakeMatchMedia();
  const query = "(pointer: coarse) and (min-width: 1px)";
  const notified: number[] = [];
  // 100 message rows subscribe, and each render reads the snapshot twice.
  const unsubscribe = Array.from({ length: 100 }, (_, row) =>
    subscribeMediaQuery(query, () => notified.push(row)),
  );
  for (let read = 0; read < 200; read++) expect(mediaQueryMatches(query)).toBe(false);
  expect(created.map((list) => list.media)).toEqual([query]);
  const list = created[0]!;
  expect(list.listeners).toBe(1);

  list.change(true);
  expect(notified).toHaveLength(100);
  expect(mediaQueryMatches(query)).toBe(true);

  unsubscribe.forEach((stop) => stop());
  expect(list.listeners).toBe(0);
});
