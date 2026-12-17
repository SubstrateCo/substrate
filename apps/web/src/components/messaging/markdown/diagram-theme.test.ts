import { diagramFont } from "./diagram-theme";
import { expect, spyOn, test } from "bun:test";

test("font-read budget: concurrent and later diagrams share one local asset request", async () => {
  const fetchFont = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => new Response(new Uint8Array([1, 2, 3])), {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
  try {
    const [first, second] = await Promise.all([diagramFont(), diagramFont()]);
    expect(first).toBe(second);
    expect(first).toContain("data:font/woff2;base64,AQID");
    expect(await diagramFont()).toBe(first);
    expect(fetchFont).toHaveBeenCalledTimes(1);
  } finally {
    fetchFont.mockRestore();
  }
});
