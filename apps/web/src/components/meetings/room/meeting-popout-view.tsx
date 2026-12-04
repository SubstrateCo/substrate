import type { ComponentProps } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { MeetingControls } from "@/components/meetings/room/meeting-controls";
import { MeetingStage } from "@/components/meetings/room/meeting-stage";
import type { MeetingControlsProps } from "@/components/meetings/room/meeting-view-types";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Video } from "lucide-react";

export function MeetingPopoutView({
  title,
  status,
  controls,
  onReturn,
  ...stage
}: ComponentProps<typeof MeetingStage> & {
  title: string;
  status?: string | null;
  controls: MeetingControlsProps;
  onReturn: () => void;
}) {
  return (
    <section aria-label={`Meeting in ${title}`} className="flex h-screen min-w-0 flex-col">
      <PageHeader
        variant="pane"
        title={title}
        icon={<Video />}
        actions={
          <Button variant="outline" size="sm" onClick={onReturn}>
            <ArrowLeft /> Return to main window
          </Button>
        }
      />
      {status && (
        <p role="status" className="px-4 py-2 text-sm text-muted-foreground">
          {status}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        <MeetingStage {...stage} />
      </div>
      <div className="shrink-0 border-t px-3 py-3">
        <MeetingControls {...controls} />
      </div>
    </section>
  );
}
