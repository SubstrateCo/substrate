interface Invitation {
  id: string;
  email: string;
  attempt: number;
  name: string | null;
  organizationName: string;
  connection?: boolean;
}

interface Dependencies {
  claim: () => Promise<Invitation | null>;
  send: (invitation: Invitation) => Promise<void>;
  finish: (invitation: Invitation, sent: boolean) => Promise<void>;
  reportFailure: (message: string) => void;
}

/** The most invitations one run attempts. */
export const sharingMailBatch = 30;

export class SharingMailWorker {
  private running: Promise<void> | undefined;

  constructor(private readonly dependencies: Dependencies) {}

  trigger() {
    this.running ??= this.flush()
      .catch(() =>
        this.dependencies.reportFailure(
          "Sharing invitation delivery is unavailable; pending mail will be retried.",
        ),
      )
      .finally(() => {
        this.running = undefined;
      });
  }

  async idle() {
    await this.running;
  }

  private async flush() {
    for (let i = 0; i < sharingMailBatch; i++) {
      const invitation = await this.dependencies.claim();
      if (!invitation) return;
      let sent = false;
      try {
        await this.dependencies.send(invitation);
        sent = true;
      } catch {
        this.dependencies.reportFailure("Sharing invitation delivery failed; it will be retried.");
      }
      await this.dependencies.finish(invitation, sent);
    }
  }
}
