import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { authClient } from "@/api/auth/client";
import { authError } from "@/api/auth/error";
import { AuthFrame } from "@/components/auth/auth-frame";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { operatorKeys } from "@/queries/operator/queries";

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
      title={enrollment ? "Set up two-factor authentication" : "Verify your second factor"}
      description="Operator access requires a verified second factor for this session."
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
          <PendingButton type="submit" pending={enable.isPending} size="lg" className="w-full">
            Set up authenticator
          </PendingButton>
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
              <Field>
                <FieldLabel htmlFor="setup-secret">Authenticator setup key</FieldLabel>
                <Input
                  id="setup-secret"
                  value={new URL(setup.totpURI).searchParams.get("secret") ?? ""}
                  readOnly
                  autoComplete="off"
                />
                <p className="text-sm text-muted-foreground">
                  Add this key to your authenticator as a time-based account. Then enter its
                  six-digit code below.
                </p>
              </Field>
              <Field>
                <FieldLabel>Backup codes</FieldLabel>
                <p className="text-sm text-muted-foreground">
                  Save these codes in a secure place before you continue. Each works once.
                </p>
                <ul className="grid grid-cols-2 gap-2 font-mono text-sm">
                  {setup.backupCodes.map((value) => (
                    <li key={value}>{value}</li>
                  ))}
                </ul>
              </Field>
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
              required
              data-missing-message="Enter your verification code."
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={verify.isPending}
            />
          </Field>
          <FormMessage error={verify.error} />
          <PendingButton type="submit" pending={verify.isPending} size="lg" className="w-full">
            Verify
          </PendingButton>
          {!enrollment && (
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              disabled={verify.isPending}
              onClick={() => {
                setBackup(!backup);
                setCode("");
                verify.reset();
              }}
            >
              {backup ? "Use authenticator code" : "Use a backup code"}
            </Button>
          )}
        </form>
      )}
    </AuthFrame>
  );
}
