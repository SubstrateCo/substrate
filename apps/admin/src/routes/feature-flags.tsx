import { flagSearch } from "@substrate/contracts/feature-flags";

import { createFileRoute } from "@tanstack/react-router";

import { FeatureFlagsPage } from "@/components/feature-flags/page";

export const Route = createFileRoute("/feature-flags")({
  validateSearch: flagSearch,
  component: Flags,
});

function Flags() {
  return <FeatureFlagsPage {...Route.useSearch()} />;
}
