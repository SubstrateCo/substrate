import { Alert, AlertDescription } from "@/components/ui/alert";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

afterEach(cleanup);

test.each([Alert, AlertDescription])(
  "%p rejects styling passed through a prop spread",
  (Component) => {
    const props = {
      className: "hidden",
      // oxlint-disable-next-line shadcn/no-inline-styles -- Verify that caller styling cannot bypass the primitive.
      style: { display: "none" },
      role: "status",
      "aria-label": "Save result",
    };
    const view = render(<Component {...props}>Your changes were saved.</Component>);
    const element = view.getByRole("status", { name: "Save result" });

    expect(element.classList.contains("hidden")).toBe(false);
    expect(element.getAttribute("style")).toBeNull();
    expect(element.textContent).toBe("Your changes were saved.");
  },
);
