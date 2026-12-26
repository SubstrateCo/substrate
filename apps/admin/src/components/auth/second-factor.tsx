import { authError } from "@substrate/contracts/auth/error";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { authClient } from "@/api/auth/client";
import { AuthFrame } from "@/components/auth/auth-frame";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { operatorKeys } from "@/queries/operator/queries";
import { Download } from "lucide-react";
import QRCode from "react-qr-code";

export function SecondFactor({
  enrollment = false,
  onCancel,
  cancelLabel,
  onVerified,
}: {
  enrollment?: boolean;
  onCancel: () => void;
  cancelLabel: string;
  onVerified?: () => void;
}) {
  const client = useQueryClient();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState(false);
  const [showSetupKey, setShowSetupKey] = useState(false);
  const [setup, setSetup] = useState<{ totpURI: string; backupCodes: string[] } | null>(null);
  const enable = useMutation({
    mutationFn: async () => {
      const result = await authClient.twoFactor.enable({ password });
      if (result.error) throw authError(result.error);
      if (result.data.method !== "totp") {
        throw new Error("Time-based authenticator setup is unavailable on this server.");
      }
      setSetup(result.data);
      setPassword("");
    },
  });
  const verify = useMutation({
    mutationFn: async () => {
      const result = backup
        ? await authClient.twoFactor.verifyBackupCode({ code })
        : await authClient.twoFactor.verifyTotp({ code });
      if (result.error) throw authError(result.error);
      setCode("");
      setSetup(null);
      await authClient.getSession({ query: { disableCookieCache: true } });
      await client.invalidateQueries({ queryKey: operatorKeys.all });
      onVerified?.();
    },
  });
  const needsSetup = enrollment && !setup;
  return (
    <AuthFrame
      title={enrollment ? "Set up your authenticator" : "Verify your second factor"}
      description={
        setup
          ? "Scan the QR code with your authenticator app."
          : "Operator access requires a verified second factor for this session."
      }
      footer={
        <Button variant="ghost" onClick={onCancel} disabled={enable.isPending || verify.isPending}>
          {cancelLabel}
        </Button>
      }
    >
      {needsSetup ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            enable.mutate();
          }}
        >
          <Field>
            <FieldLabel htmlFor="setup-password">Current password</FieldLabel>
            <Input
              id="setup-password"
              type="password"
              autoComplete="current-password"
              required
              data-missing-message="Enter your current password."
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={enable.isPending}
            />
          </Field>
          <FormMessage
            error={enable.error}
            errorDescription="Couldn't set up an authenticator. This server must support time-based authenticator codes."
          />
          <div className="grid">
            <PendingButton type="submit" pending={enable.isPending} size="lg">
              Set up authenticator
            </PendingButton>
          </div>
        </form>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            verify.mutate();
          }}
        >
          {setup && (
            <div className="space-y-4">
              <div className="flex flex-col items-center gap-2">
                <div className="mx-auto w-fit max-w-full rounded-lg bg-white p-4">
                  <QRCode
                    value={setup.totpURI}
                    size={192}
                    className="h-auto max-w-full"
                    title="Scan to set up your authenticator"
                  />
                </div>
                <Button
                  type="button"
                  variant="link"
                  aria-expanded={showSetupKey}
                  aria-controls="manual-setup"
                  onClick={() => setShowSetupKey(!showSetupKey)}
                >
                  {showSetupKey ? "Hide setup key" : "Can't scan? Use a setup key"}
                </Button>
              </div>
              <div id="manual-setup" hidden={!showSetupKey}>
                {showSetupKey && (
                  <Field>
                    <FieldLabel htmlFor="setup-secret">Authenticator setup key</FieldLabel>
                    <Input
                      id="setup-secret"
                      value={new URL(setup.totpURI).searchParams.get("secret") ?? ""}
                      readOnly
                      autoComplete="off"
                    />
                    <p className="text-sm text-muted-foreground">
                      Add this key to your authenticator as a time-based account.
                    </p>
                  </Field>
                )}
              </div>
              <section
                className="space-y-3 rounded-lg border border-border bg-muted/30 p-4"
                aria-labelledby="backup-codes-title"
              >
                <Heading level={2} id="backup-codes-title">
                  Keep a way back in
                </Heading>
                <p className="text-sm text-muted-foreground">
                  Save your backup codes somewhere safe in case you lose your phone. Each code works
                  once.
                </p>
                <div className="grid">
                  <Button asChild variant="outline">
                    <a
                      download="substrate-backup-codes.txt"
                      href={`data:text/plain;charset=utf-8,${encodeURIComponent(
                        [
                          "Substrate backup codes",
                          "",
                          "Keep these codes in a safe place. Do not share them.",
                          "Use a code to sign in if you lose access to your authenticator. Each code works once.",
                          "",
                          ...setup.backupCodes,
                          "",
                        ].join("\n"),
                      )}`}
                    >
                      <Download aria-hidden="true" />
                      Download backup codes
                    </a>
                  </Button>
                </div>
              </section>
            </div>
          )}
          <Field>
            <FieldLabel htmlFor="verification-code">
              {backup ? "Backup code" : "Authenticator code"}
            </FieldLabel>
            <Input
              id="verification-code"
              autoComplete="one-time-code"
              inputMode={backup ? "text" : "numeric"}
              placeholder={setup ? "Enter 6-digit code" : undefined}
              required
              data-missing-message="Enter your verification code."
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={verify.isPending}
            />
          </Field>
          <FormMessage error={verify.error} />
          <div className="grid">
            <PendingButton type="submit" pending={verify.isPending} size="lg">
              Verify
            </PendingButton>
          </div>
          {!enrollment && (
            <div className="grid">
              <Button
                type="button"
                variant="ghost"
                disabled={verify.isPending}
                onClick={() => {
                  setBackup(!backup);
                  setCode("");
                  verify.reset();
                }}
              >
                {backup ? "Use authenticator code" : "Use a backup code"}
              </Button>
            </div>
          )}
        </form>
      )}
    </AuthFrame>
  );
}
