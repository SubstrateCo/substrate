import "@/components/test-support";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { Button } = await import("./button");

afterEach(cleanup);

test("external links keep their destination and opener protection despite unsafe runtime props", () => {
  const unsafeProps = Object.fromEntries([
    ["href", "https://untrusted.example/"],
    ["target", "_self"],
    ["rel", "opener"],
  ]);
  const view = render(
    <Button externalHref="https://vendor.example/install" {...unsafeProps}>
      Install guide
    </Button>,
  );

  const link = view.getByRole("link", { name: "Install guide" });
  expect(link.getAttribute("href")).toBe("https://vendor.example/install");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
});
