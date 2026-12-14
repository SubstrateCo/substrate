import { badgeLabel } from "@substrate/contracts/attention";

export function createBadgeArtwork<Atlas, Image>(
  load: () => Atlas,
  render: (atlas: Atlas, label: string) => Image,
) {
  let atlas: Atlas | undefined;
  let previous: { label: string; image: Image } | undefined;
  return (label: string) => {
    if (!label) return null;
    if (previous?.label !== label) previous = { label, image: render((atlas ??= load()), label) };
    return previous.image;
  };
}

export function createAttentionBadge(apply: (label: string, description: string) => void) {
  let previous: number | undefined;
  const set = (count: number) => {
    if (previous === count) return;
    previous = count;
    apply(
      badgeLabel(count),
      count ? `${count} ${count === 1 ? "item needs" : "items need"} your attention` : "",
    );
  };
  return { set, clear: () => set(0) };
}
