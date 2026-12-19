import { appProviders } from "@/components/test-support";
import { render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { ProviderMark } = await import("./provider-mark");
const { providerMarkAssets } = await import("./assets");
const { ActorKindTag } = await import("@/components/people/actor-avatar");
const Providers = await appProviders();

const registered = { ...providerMarkAssets };
afterEach(() => {
  Object.assign(providerMarkAssets, registered);
});

const sources = (container: HTMLElement) =>
  [...container.querySelectorAll("img")].map((image) => image.getAttribute("src"));

test("draws the neutral monogram for a provider without registered files", () => {
  delete providerMarkAssets.grok_bot;
  const { container } = render(<ProviderMark provider="grok_bot" />);
  expect(container.querySelector("img")).toBeNull();
  expect(container.textContent).toBe("G");
});

test("draws the provider's registered files, light and dark, instead of the monogram", () => {
  const { container } = render(<ProviderMark provider="openai_dots" />);
  expect(sources(container)).toEqual([
    registered.openai_dots!.light,
    registered.openai_dots!.dark!,
  ]);
  expect(container.textContent).toBe("");
});

test("a single-colour file is inverted in dark mode, not replaced or recoloured", () => {
  const { container } = render(<ProviderMark provider="grok_bot" />);
  expect(sources(container)).toEqual([registered.grok_bot!.light]);
  expect(container.querySelector("img")?.parentElement?.className).toContain(
    "dark:has-[img]:invert",
  );
});

test("a mark with clear space in its file is drawn enlarged inside a clipping box", () => {
  const { container } = render(
    <>
      <ProviderMark provider="openai_dots" />
      <ProviderMark provider="muse" />
    </>,
  );
  const images = [...container.querySelectorAll("img")];
  expect(images).toHaveLength(3);
  const [light, dark, muse] = images;
  for (const image of [light!, dark!]) {
    expect(image.parentElement?.className).toContain(
      `has-[img]:scale-${registered.openai_dots!.scale}`,
    );
    expect(image.closest(".overflow-hidden")).not.toBeNull();
  }
  expect(muse!.parentElement?.className).not.toContain("scale-");
});

test("a mark beside text is hidden; a standalone mark names the provider", () => {
  const { container, getByRole } = render(
    <Providers>
      <ProviderMark provider="muse" />
      <ProviderMark provider="openai_dots" label />
    </Providers>,
  );
  expect(container.querySelector('[aria-hidden="true"] img')).not.toBeNull();
  expect(getByRole("img", { name: "OpenAI Dots assistant" })).toBeDefined();
});

test("an assistant's tag names its provider; an internal agent's says Agent; a person has none", () => {
  const { container } = render(
    <>
      <ActorKindTag actor={{ kind: "agent", name: "Nova", avatar: null, provider: "muse" }} />
      <span>|</span>
      <ActorKindTag actor={{ kind: "agent", name: "Scout", avatar: null, provider: null }} />
      <span>|</span>
      <ActorKindTag actor={{ kind: "person", name: "Ada", image: null }} />
    </>,
  );
  // The mark is decorative, so the tag reads "Muse assistant".
  expect(container.textContent).toBe("Muse assistant|Agent|");
  expect(container.querySelector('[aria-hidden="true"] img')).not.toBeNull();
});
