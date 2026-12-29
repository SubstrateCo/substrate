import "@/components/test-support";
import { afterEach, expect, test } from "bun:test";

const { OutputLog } = await import("./command-output");
const { cleanup, render } = await import("@testing-library/react");

afterEach(cleanup);

test("keyboard focus follows the same link when older command output is trimmed", () => {
  const log = (output: string) => <OutputLog label="Sign-in output" output={output} />;
  const prompts = "Visit https://example.org/login\nRetry https://example.org/login\n";
  const view = render(log(`Help https://example.org/help\n${prompts}`));
  const retry = () => view.getAllByRole("link", { name: "https://example.org/login" })[1];
  retry()?.focus();
  view.rerender(log(`${prompts}More https://example.org/info\n`));
  expect(document.activeElement).toBe(retry());
});
