import { createFileRoute } from "@tanstack/react-router";

import { DownloadScreen } from "@/components/onboarding/download-screen";
import { isMobileBrowser } from "@/lib/desktop/installer";
import { desktopReleaseQueryOptions } from "@/queries/desktop/release";

export const Route = createFileRoute("/_public/download")({
  loader: async ({ context }) => {
    if (!isMobileBrowser(navigator))
      await context.queryClient.query(desktopReleaseQueryOptions()).catch(() => {
        // Keep the installer's error state and retry action on this page.
      });
  },
  component: Download,
});

function Download() {
  return <DownloadScreen destination={Route.useSearch().redirect} />;
}
