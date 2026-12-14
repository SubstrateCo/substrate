import { createFileRoute } from "@tanstack/react-router";

import { ShareUnavailable } from "@/components/sharing/share-unavailable";

export const Route = createFileRoute("/_public/share")({
  component: ShareUnavailable,
});
