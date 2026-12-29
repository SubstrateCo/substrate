import { releaseHighlightsSchema } from "@substrate/contracts/desktop/release-notes";
import type { DesktopReleaseNotes } from "@substrate/contracts/desktop/updates-ipc";

import type { ReleaseRepository } from "./release-repository.ts";
import { MutableHashSet, Order } from "effect";
import { z } from "zod";

const releaseSchema = z.object({
  tag_name: z.string(),
  body: z.string().nullable(),
  draft: z.boolean(),
  prerelease: z.boolean(),
});

function versionParts(version: string) {
  if (!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return;
  const parts = version.replace(/^v/, "").split(".").map(Number);
  return parts.every(Number.isSafeInteger) ? parts : undefined;
}

const compare = Order.Array(Order.Number);

export function selectReleaseNotes(
  releases: z.infer<typeof releaseSchema>[],
  current: string,
  previous: string | null,
): DesktopReleaseNotes {
  const installed = versionParts(current);
  const checkpoint = previous ? versionParts(previous) : undefined;
  if (!installed) throw new Error("Invalid installed release version.");
  if (checkpoint && compare(installed, checkpoint) <= 0) return [];
  const selected = releases.flatMap((release) => {
    const parts = versionParts(release.tag_name);
    if (!parts || release.draft || release.prerelease) return [];
    const relative = compare(parts, installed);
    if (relative > 0 || (checkpoint ? compare(parts, checkpoint) <= 0 : relative !== 0)) return [];
    const metadata = release.body?.match(/<!-- substrate:release-notes\n([\s\S]*?)\n-->/)?.[1];
    if (!metadata) return [];
    const highlights = releaseHighlightsSchema.parse(JSON.parse(metadata));
    return [{ version: release.tag_name.replace(/^v/, ""), highlights, parts }];
  });
  const seen = MutableHashSet.empty<readonly (string | undefined)[]>();
  return selected
    .sort((a, b) => compare(b.parts, a.parts))
    .flatMap(({ version, highlights }) =>
      highlights.map((highlight) => ({ ...highlight, version })),
    )
    .filter(({ title, description, media }) => {
      const key = [title, description, media?.type, media?.src];
      if (MutableHashSet.has(seen, key)) return false;
      MutableHashSet.add(seen, key);
      return true;
    })
    .slice(0, 5);
}

export async function loadReleaseNotes(options: {
  repository: ReleaseRepository;
  current: string;
  previous: string | null;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
}): Promise<DesktopReleaseNotes | null> {
  const { repository, current, previous } = options;
  const installed = versionParts(current);
  const checkpoint = previous ? versionParts(previous) : undefined;
  if (installed && checkpoint && compare(installed, checkpoint) <= 0) return null;
  const base = `https://api.github.com/repos/${repository.owner}/${repository.repo}/releases`;
  const url = checkpoint ? `${base}?per_page=100` : `${base}/tags/v${encodeURIComponent(current)}`;
  const response = await options.fetch(url, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Substrate-Desktop" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Could not load release notes.");
  const json: unknown = await response.json();
  const releases = checkpoint ? z.array(releaseSchema).parse(json) : [releaseSchema.parse(json)];
  // A stale feed must not permanently consume the installed release's notes.
  if (!releases.some((release) => release.tag_name === `v${current}` && !release.draft))
    throw new Error("Installed release is not in the public feed yet.");
  return selectReleaseNotes(releases, current, previous);
}
