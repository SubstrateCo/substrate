import { createFileRoute } from "@tanstack/react-router";

import { DownloadScreen } from "@/components/onboarding/download-screen";
import { preloadDesktopRelease } from "@/routes/-helpers";

export const Route = createFileRoute("/_public/download")({
  loader: preloadDesktopRelease,
  component: Download,
});

function Download() {
  return <DownloadScreen destination={Route.useSearch().redirect} />;
}
