import type { AppId } from "@substrate/contracts/apps";

import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { Button } from "@/components/ui/button";
import {
  experimentalAppsDescription,
  isExperimentalApp,
} from "@/components/workspace/apps/experimental-apps";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { workspaceApps } from "@/components/workspace/apps/workspace-apps";
import { Blocks, FlaskConical } from "lucide-react";

export function AppAvailability({ app, children }: { app: AppId; children: ReactNode }) {
  const apps = useOrganizationApps();
  if (apps.error) return <ErrorState title="Couldn’t load available apps" onRetry={apps.retry} />;
  if (!apps.ready) return <LoadingState label="Loading available apps" />;
  const label = workspaceApps.find((item) => item.id === app)?.label ?? "This app";
  if (apps.enabled(app)) {
    if (!isExperimentalApp(app)) return children;
    return (
      <>
        <InlineNotice icon={FlaskConical} className="shrink-0">
          {label} is experimental. {experimentalAppsDescription}
        </InlineNotice>
        {children}
      </>
    );
  }
  return (
    <ContentNotice
      variant="pane"
      icon={Blocks}
      title={`${label} is disabled`}
      description="This workspace app is disabled. Existing data is preserved. An owner or admin can enable it for everyone in Apps settings."
      action={
        <Button variant="outline" asChild>
          <Link to="/settings/organization/apps">View apps</Link>
        </Button>
      }
    />
  );
}
