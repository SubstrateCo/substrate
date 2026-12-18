import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const calls: {
  source: string;
  signal: AbortSignal;
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}[] = [];
await mock.module("./render-diagram", () => ({
  renderDiagram: (source: string, _language: string, _dark: boolean, signal: AbortSignal) =>
    new Promise<string>((resolve, reject) => calls.push({ source, signal, resolve, reject })),
}));
let intersect: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
Object.assign(globalThis, {
  IntersectionObserver: class {
    constructor(callback: typeof intersect) {
      intersect = callback;
    }
    observe() {}
    disconnect() {}
  },
});
const { MarkdownCodeBlock } = await import("./markdown-code-block");
const { ThemeContext } = await import("@/components/theme/theme-context");
const { TooltipProvider } = await import("@/components/ui/tooltip");

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <ThemeContext
        value={{ theme: "light", systemTheme: "light", resolvedTheme: "light", setTheme: () => {} }}
      >
        <TooltipProvider>{children}</TooltipProvider>
      </ThemeContext>
    </QueryClientProvider>
  );
}
let client: QueryClient;
function setup() {
  calls.length = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

test("layout budget: zero offscreen renders; one render across source toggles and unchanged updates", async () => {
  setup();
  const ui = render(<MarkdownCodeBlock code={"flowchart LR\nA-->B"} language="mermaid" />, {
    wrapper,
  });
  try {
    expect(calls).toHaveLength(0);
    await act(async () => intersect?.([{ isIntersecting: true }]));
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => calls[0]!.resolve("data:image/svg+xml,test"));
    await waitFor(() =>
      expect(ui.getByAltText("mermaid diagram").getAttribute("src")).toBe(
        "data:image/svg+xml,test",
      ),
    );
    fireEvent.click(ui.getByRole("button", { name: "View source" }));
    expect(ui.container.querySelector("code")?.textContent).toBe("flowchart LR\nA-->B");
    fireEvent.click(ui.getByRole("button", { name: "View diagram" }));
    ui.rerender(<MarkdownCodeBlock code={"flowchart LR\nA-->B"} language="mermaid" />);
    expect(calls).toHaveLength(1);
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("an old async render cannot replace edited diagram content", async () => {
  setup();
  const ui = render(<MarkdownCodeBlock code="old" language="plantuml" />, { wrapper });
  try {
    await act(async () => intersect?.([{ isIntersecting: true }]));
    await waitFor(() => expect(calls).toHaveLength(1));
    ui.rerender(<MarkdownCodeBlock code="new" language="plantuml" />);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]!.signal.aborted).toBe(true);
    await act(async () => calls[1]!.resolve("data:image/svg+xml,new"));
    await act(async () => calls[0]!.resolve("data:image/svg+xml,old"));
    await waitFor(() =>
      expect(ui.getByAltText("plantuml diagram").getAttribute("src")).toBe(
        "data:image/svg+xml,new",
      ),
    );
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("failed diagrams preserve copyable source without retrying layout", async () => {
  setup();
  const ui = render(<MarkdownCodeBlock code="broken" language="mermaid" />, { wrapper });
  try {
    await act(async () => intersect?.([{ isIntersecting: true }]));
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => calls[0]!.reject(new Error("invalid syntax")));
    await waitFor(() => expect(ui.getByText(/Unable to preview diagram/)).toBeDefined());
    fireEvent.click(ui.getByRole("button", { name: "View source" }));
    expect(ui.getByText("broken")).toBeDefined();
    expect(ui.getByRole("button", { name: "Copy source" })).toBeDefined();
    expect(calls).toHaveLength(1);
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("streamed source updates coalesce into one layout of the final source", async () => {
  setup();
  const ui = render(<MarkdownCodeBlock code="partial" language="mermaid" />, { wrapper });
  try {
    await act(async () => intersect?.([{ isIntersecting: true }]));
    ui.rerender(<MarkdownCodeBlock code="still partial" language="mermaid" />);
    ui.rerender(<MarkdownCodeBlock code="complete" language="mermaid" />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.source).toBe("complete");
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("streaming retains the last valid preview until the replacement is ready without repeating its layout", async () => {
  setup();
  const ui = render(<MarkdownCodeBlock code="first" language="mermaid" />, { wrapper });
  try {
    await act(async () => intersect?.([{ isIntersecting: true }]));
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => calls[0]!.resolve("data:image/svg+xml,first"));
    await waitFor(() =>
      expect(ui.getByAltText("mermaid diagram").getAttribute("src")).toBe(
        "data:image/svg+xml,first",
      ),
    );
    ui.rerender(<MarkdownCodeBlock code="edited" language="mermaid" />);
    expect(ui.getByAltText("mermaid diagram").getAttribute("src")).toBe("data:image/svg+xml,first");
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(ui.getByAltText("mermaid diagram").getAttribute("src")).toBe("data:image/svg+xml,first");
    await act(async () => calls[1]!.resolve("data:image/svg+xml,edited"));
    await waitFor(() =>
      expect(ui.getByAltText("mermaid diagram").getAttribute("src")).toBe(
        "data:image/svg+xml,edited",
      ),
    );
    expect(calls).toHaveLength(2);
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("revisit budget: remounting a rendered diagram shows it immediately without re-rendering", async () => {
  setup();
  const first = render(<MarkdownCodeBlock code={"flowchart LR\nA-->B"} language="mermaid" />, {
    wrapper,
  });
  try {
    await act(async () => intersect?.([{ isIntersecting: true }]));
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(async () => calls[0]!.resolve("data:image/svg+xml,cached"));
    await waitFor(() =>
      expect(first.getByAltText("mermaid diagram").getAttribute("src")).toBe(
        "data:image/svg+xml,cached",
      ),
    );
    first.unmount();
    const second = render(<MarkdownCodeBlock code={"flowchart LR\nA-->B"} language="mermaid" />, {
      wrapper,
    });
    try {
      // Cached diagram renders on first paint with zero additional layout calls.
      expect(second.getByAltText("mermaid diagram").getAttribute("src")).toBe(
        "data:image/svg+xml,cached",
      );
      expect(calls).toHaveLength(1);
    } finally {
      second.unmount();
    }
  } finally {
    first.unmount();
    client.clear();
  }
});
