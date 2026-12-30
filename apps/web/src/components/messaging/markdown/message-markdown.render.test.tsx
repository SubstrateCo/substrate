import * as references from "./remark/remark-workspace-references";
import { appProviders } from "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, spyOn, test } from "bun:test";

const { MessageMarkdown } = await import("./message-markdown");
const Providers = await appProviders();
const id = "00000000-0000-4000-8000-000000000001";

test("reference punctuation stays outside the chip and survives reference resolution", () => {
  const body = `Source: @[thread:${id}]. Next sentence.`;
  const passes = spyOn(references, "remarkWorkspaceReferences");
  const view = render(<MessageMarkdown body={body} references={[]} referencesLoading />, {
    wrapper: Providers,
  });
  try {
    expect(view.container.querySelector("p")?.textContent).toBe(
      "Source: Loading reference. Next sentence.",
    );

    view.rerender(
      <MessageMarkdown
        body={body}
        references={[{ id, kind: "thread", label: "Original discussion" }]}
      />,
    );
    expect(view.container.querySelector("p")?.textContent).toBe(
      "Source: Original discussion. Next sentence.",
    );
    const chip = view.getByText("Original discussion").parentElement;
    expect(chip?.textContent).toBe("Original discussion");
    expect(chip?.nextElementSibling?.textContent).toBe(".");
    expect(chip?.parentElement?.textContent).toBe("Original discussion.");

    view.rerender(<MessageMarkdown body={body} references={[]} />);
    expect(view.container.querySelector("p")?.textContent).toBe(
      "Source: Unavailable reference. Next sentence.",
    );
    expect(passes).toHaveBeenCalledTimes(1);

    view.rerender(<MessageMarkdown body={`Edited: @[thread:${id}]`} references={[]} />);
    expect(view.container.querySelector("p")?.textContent).toBe("Edited: Unavailable reference");
    expect(passes).toHaveBeenCalledTimes(2);
  } finally {
    passes.mockRestore();
    view.unmount();
  }
});
