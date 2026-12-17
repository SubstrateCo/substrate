import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { providerMarkAssets } from "./assets";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Image } from "@/components/ui/image";
import { providerKindLabel, providerMonogram } from "@/lib/external-assistants/providers";
import { cva } from "class-variance-authority";
import { cn } from "cn";

export type ProviderMarkSize = "xs" | "sm" | "md";

const markVariants = cva("inline-grid shrink-0 place-items-center", {
  variants: {
    size: { xs: "size-3", sm: "size-4", md: "size-5" },
  },
});

/** Keys match `ProviderMarkScale`; 100 draws the file at its own size. */
const imageVariants = cva("grid size-full place-items-center", {
  variants: {
    invert: { true: "dark:has-[img]:invert", false: "" },
    scale: {
      100: "",
      125: "has-[img]:scale-125",
      150: "has-[img]:scale-150",
      175: "has-[img]:scale-175",
      200: "has-[img]:scale-200",
    },
  },
});

const monogramVariants = cva(
  "bg-muted leading-none font-medium text-muted-foreground select-none",
  {
    variants: {
      size: {
        xs: "rounded-sm text-micro",
        sm: "rounded-md text-micro",
        md: "rounded-md text-xs",
      },
    },
  },
);

/** The neutral tile for a provider whose own mark is not registered, or fails to load. */
function ProviderMonogram({
  provider,
  size,
}: {
  provider: ExternalProvider;
  size: ProviderMarkSize;
}) {
  return (
    <span className={cn(markVariants({ size }), monogramVariants({ size }))}>
      {providerMonogram(provider)}
    </span>
  );
}

/**
 * The provider's file fills the box as it is: no tile, no recolouring. A mark with clear space
 * in its file is drawn enlarged; the box clips only that clear space.
 */
function Mark({ provider, size }: { provider: ExternalProvider; size: ProviderMarkSize }) {
  const asset = providerMarkAssets[provider];
  const monogram = <ProviderMonogram provider={provider} size={size} />;
  if (!asset) return monogram;
  return (
    <span className={cn(markVariants({ size }), "overflow-hidden")}>
      <span
        className={imageVariants({ invert: !!asset.invertInDark, scale: asset.scale ?? 100 })}
      >
        <Image
          src={asset.light}
          darkSrc={asset.dark}
          fallback={monogram}
          layout="fill"
          fit="contain"
        />
      </span>
    </span>
  );
}

/**
 * The provider of an external assistant. Beside text that names it, the mark is decorative;
 * with `label`, it stands alone and names the provider to screen readers and in a tooltip.
 */
export function ProviderMark({
  provider,
  size = "sm",
  label = false,
}: {
  provider: ExternalProvider;
  size?: ProviderMarkSize;
  label?: boolean;
}) {
  if (!label)
    return (
      <span aria-hidden="true" className="inline-flex shrink-0">
        <Mark provider={provider} size={size} />
      </span>
    );
  const name = providerKindLabel(provider);
  return (
    <ActionTooltip label={name}>
      <span role="img" aria-label={name} tabIndex={0} className="inline-flex shrink-0">
        <Mark provider={provider} size={size} />
      </span>
    </ActionTooltip>
  );
}
