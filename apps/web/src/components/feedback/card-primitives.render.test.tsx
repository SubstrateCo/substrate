import "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { Card, CardHeader, CardTitle, CardDescription, CardContent } =
  await import("@/components/ui/card");

test.each([Card, CardHeader, CardTitle, CardDescription, CardContent])(
  "%p rejects styling passed through a prop spread",
  (Component) => {
    const props = {
      className: "hidden",
      // oxlint-disable-next-line shadcn/no-inline-styles -- Verify that caller styling cannot bypass the primitive.
      style: { display: "none" },
      "aria-label": "Account details",
    };
    const view = render(<Component {...props}>Your account details</Component>);
    const element = view.getByLabelText("Account details");

    expect(element.classList.contains("hidden")).toBe(false);
    expect(element.getAttribute("style")).toBeNull();
    expect(element.textContent).toBe("Your account details");
  },
);
