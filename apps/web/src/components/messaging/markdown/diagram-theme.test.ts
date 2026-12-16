import { diagramFont, themedPlantUml, type DiagramTheme } from "./diagram-theme";
import { expect, spyOn, test } from "bun:test";

const theme: DiagramTheme = {
  dark: true,
  text: "#eeeeee",
  muted: "#aaaaaa",
  surface: "#202020",
  node: "#282828",
  border: "#383838",
  fontFamily: "Geist Variable",
};

test("PlantUML defaults are inserted inside the diagram without rewriting authored content", () => {
  const source = "@startuml release\nAlice -> Bob: Review\n@enduml";
  const result = themedPlantUml(source, theme);
  expect(result.startsWith("@startuml release\nskinparam")).toBe(true);
  expect(result).toContain(`skinparam classBackgroundColor ${theme.node}`);
  expect(result).toContain(`skinparam participantBorderColor ${theme.border}`);
  expect(result).toContain(`skinparam defaultFontName ${theme.fontFamily}`);
  expect(result.endsWith("\nAlice -> Bob: Review\n@enduml")).toBe(true);
  expect(themedPlantUml("invalid source", theme)).toBe("invalid source");
});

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
