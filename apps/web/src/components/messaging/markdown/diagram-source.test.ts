import { diagramLanguage, diagramSourceError, maxDiagramLength } from "./diagram-source";
import { expect, test } from "bun:test";

test("only explicit supported fences opt into diagram rendering", () => {
  expect(diagramLanguage("language-mermaid")).toBe("mermaid");
  expect(diagramLanguage("language-plantuml")).toBe("plantuml");
  expect(diagramLanguage("language-puml")).toBe("plantuml");
  expect(diagramLanguage("language-Mermaid extra")).toBe("mermaid");
  expect(diagramLanguage("language-js")).toBeUndefined();
  expect(diagramLanguage(undefined)).toBeUndefined();
});

test("source limits and remote resources fail before engine loading", () => {
  expect(diagramSourceError("a".repeat(maxDiagramLength + 1), "mermaid")).toBeDefined();
  expect(diagramSourceError(" ", "plantuml")).toBeDefined();
  expect(diagramSourceError("!includeurl https://example.test/private", "plantuml")).toBeDefined();
  expect(diagramSourceError("!include local.puml", "plantuml")).toBeDefined();
  expect(
    diagramSourceError('flowchart LR\n A@{ img: "https://example.test" }', "mermaid"),
  ).toBeDefined();
  expect(diagramSourceError("flowchart LR\n A-->B", "mermaid")).toBeUndefined();
  expect(diagramSourceError("@startuml\nAlice -> Bob: Hello\n@enduml", "plantuml")).toBeUndefined();
});
