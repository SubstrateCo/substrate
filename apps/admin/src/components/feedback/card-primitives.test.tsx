import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(cleanup);

test.each([Card, CardContent, CardDescription, CardHeader, CardTitle])(
  "%p rejects styling passed through a prop spread",
  (Component) => {
    const props = {
      className: "hidden",
      // oxlint-disable-next-line shadcn/no-inline-styles -- Verify that caller styling cannot bypass the primitive.
      style: { display: "none" },
      role: "status",
      "aria-label": "Card content",
    };
    const view = render(<Component {...props}>Your account details.</Component>);
    const element = view.getByRole("status", { name: "Card content" });

    expect(element.classList.contains("hidden")).toBe(false);
    expect(element.getAttribute("style")).toBeNull();
    expect(element.textContent).toBe("Your account details.");
  },
);
