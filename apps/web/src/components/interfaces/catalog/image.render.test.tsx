import "@/components/test-support";
import type { Spec, StateModel } from "@json-render/react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test";

const organizationId = "0193a5e0-0000-7000-8000-000000000001";
const fileRecordId = "0193a5e0-0000-7000-8000-000000000002";
const otherFileRecordId = "0193a5e0-0000-7000-8000-000000000003";
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId, userId: "viewer" }),
}));
const fetchImage = mock(async () => new Blob([new Uint8Array([1, 2])], { type: "image/png" }));
await mock.module("@/lib/interfaces/image", () => ({ fetchInterfaceImage: fetchImage }));

const { fileImageUrl } = await import("@/api/files/library");
const { ImageView } = await import("./image");
const { InterfaceNetworkContext } = await import("../network-context");
const { JSONUIProvider, Renderer } = await import("@json-render/react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const createUrl = spyOn(URL, "createObjectURL").mockReturnValue("blob:interface-image");
const revokeUrl = spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
const registry = {
  Image: ImageView,
  Stack: ({ children }: { children?: import("react").ReactNode }) => <div>{children}</div>,
};

afterEach(() => {
  cleanup();
  client.clear();
  fetchImage.mockClear();
  createUrl.mockClear();
  revokeUrl.mockClear();
});
afterAll(() => {
  createUrl.mockRestore();
  revokeUrl.mockRestore();
});

function imageSpec(props: Spec["elements"][string]["props"]): Spec {
  return { root: "image", elements: { image: { type: "Image", props } } };
}

function view(spec: Spec, state: StateModel = {}) {
  return (
    <QueryClientProvider client={client}>
      <JSONUIProvider registry={registry} initialState={state}>
        <Renderer spec={spec} registry={registry} />
      </JSONUIProvider>
    </QueryClientProvider>
  );
}

test("an interface image resolves a saved file in the viewer's workspace", () => {
  const ui = render(
    view(imageSpec({ source: { $state: "/image" }, alt: "Release diagram" }), {
      image: { fileRecordId },
    }),
  );
  expect(ui.getByRole("img", { name: "Release diagram" }).getAttribute("src")).toBe(
    fileImageUrl(organizationId, fileRecordId),
  );
});

test.each([
  undefined,
  null,
  "https://tracker.example/image.png",
  "data:image/png;base64,AAAA",
  { fileRecordId: "https://tracker.example/image.png" },
  { fileRecordId: "../private" },
  { fileRecordId, organizationId: otherFileRecordId },
  { fileRecordId, src: "https://tracker.example/image.png" },
  { attachmentId: fileRecordId },
  { url: "https://tracker.example/image.png" },
  { url: "http://tracker.example/image.png" },
  { url: "file:///private/image.png" },
  { url: "data:image/png;base64,AAAA" },
  { url: "https://127.0.0.1/image.png" },
])("an invalid resolved image source never creates an image element: %j", (source) => {
  const ui = render(view(imageSpec({ source: { $state: "/image" }, alt: "" }), { image: source }));
  expect(ui.container.querySelector("img")).toBeNull();
  expect(ui.getByRole("status").textContent).toBe("Image unavailable");
  expect(fetchImage).not.toHaveBeenCalled();
});

test("repeated images validate each resolved item before assigning a source", () => {
  const ui = render(
    view(
      {
        root: "images",
        elements: {
          images: {
            type: "Stack",
            repeat: { statePath: "/rows", key: "id" },
            props: {},
            children: ["image"],
          },
          image: {
            type: "Image",
            props: { source: { $item: "image" }, alt: { $item: "alt" } },
          },
        },
      },
      {
        rows: [
          { id: "safe", image: { fileRecordId }, alt: "Approved diagram" },
          { id: "unsafe", image: "https://tracker.example/image.png", alt: "External diagram" },
        ],
      },
    ),
  );
  expect(ui.getAllByRole("img")).toHaveLength(1);
  expect(ui.getByRole("img", { name: "Approved diagram" }).getAttribute("src")).toBe(
    fileImageUrl(organizationId, fileRecordId),
  );
  expect(ui.getByRole("status").textContent).toBe("Image unavailable");
});

test("an unavailable preview falls back and a different file can render", () => {
  const ui = render(view(imageSpec({ source: { fileRecordId }, alt: "Release diagram" })));
  fireEvent.error(ui.getByRole("img"));
  expect(ui.queryByRole("img")).toBeNull();
  expect(ui.getByRole("status").textContent).toBe("Image unavailable");

  ui.rerender(view(imageSpec({ source: { fileRecordId: otherFileRecordId }, alt: "New diagram" })));
  expect(ui.queryByRole("status")).toBeNull();
  expect(ui.getByRole("img", { name: "New diagram" }).getAttribute("src")).toBe(
    fileImageUrl(organizationId, otherFileRecordId),
  );
});

test("a dynamic invalid alt value cannot reach the image primitive", () => {
  const ui = render(
    view(imageSpec({ source: { fileRecordId }, alt: { $state: "/alt" } }), {
      alt: { text: "bad" },
    }),
  );
  expect(ui.container.querySelector("img")).toBeNull();
  expect(ui.getByRole("status").textContent).toBe("Image unavailable");
});

test("an allowed bound URL renders only an owned blob and releases it on unmount", async () => {
  const url = "https://images.example.com/diagram.png";
  const ui = render(
    <InterfaceNetworkContext value={["images.example.com"]}>
      {view(imageSpec({ source: { $state: "/image" }, alt: "External diagram" }), {
        image: { url },
      })}
    </InterfaceNetworkContext>,
  );
  await waitFor(() =>
    expect(ui.getByRole("img", { name: "External diagram" }).getAttribute("src")).toBe(
      "blob:interface-image",
    ),
  );
  expect(fetchImage).toHaveBeenCalledWith(url, ["images.example.com"], expect.any(AbortSignal));
  ui.unmount();
  expect(revokeUrl).toHaveBeenCalledWith("blob:interface-image");
});

test("removing a URL's host policy hides its cached image without another fetch", async () => {
  const spec = imageSpec({
    source: { url: "https://images.example.com/diagram.png" },
    alt: "Diagram",
  });
  const ui = render(
    <InterfaceNetworkContext value={["images.example.com"]}>{view(spec)}</InterfaceNetworkContext>,
  );
  await waitFor(() => expect(ui.getByRole("img", { name: "Diagram" })).toBeDefined());
  ui.rerender(<InterfaceNetworkContext value={[]}>{view(spec)}</InterfaceNetworkContext>);
  expect(ui.queryByRole("img")).toBeNull();
  expect(ui.getByRole("status").textContent).toBe("Image unavailable");
  expect(fetchImage).toHaveBeenCalledTimes(1);
  expect(revokeUrl).toHaveBeenCalledWith("blob:interface-image");
});
