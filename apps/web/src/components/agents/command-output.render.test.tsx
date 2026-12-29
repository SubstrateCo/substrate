import "@/components/test-support";
import { afterEach, expect, test } from "bun:test";

const { OutputLog } = await import("./command-output");
const { cleanup, render } = await import("@testing-library/react");

afterEach(cleanup);

test("keyboard focus follows the same link when older command output is trimmed", () => {
  const log = (output: string) => <OutputLog label="Sign-in output" output={output} />;
  const view = render(log("Help https://example.org/help\nVisit https://example.org/login\n"));
  view.getByRole("link", { name: "https://example.org/login" }).focus();
  view.rerender(log("Visit https://example.org/login\nMore https://example.org/info\n"));
  expect(document.activeElement).toBe(view.getByRole("link", { name: "https://example.org/login" }));
});
