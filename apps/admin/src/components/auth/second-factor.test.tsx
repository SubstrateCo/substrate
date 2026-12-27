import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const setup = {
  method: "totp",
  totpURI: "otpauth://totp/Substrate:operator@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Substrate",
  backupCodes: ["backup-one", "backup-two"],
};
const enable = mock(async (_input: { password: string }) => ({ data: setup, error: null }));
const verifyTotp = mock(async (_input: { code: string }) => ({
  data: null,
  error: { message: "Invalid verification code", status: 400, statusText: "Bad Request" },
}));
const verifyBackupCode = mock(async (_input: { code: string }) => ({
  data: null,
  error: { message: "Invalid backup code", status: 400, statusText: "Bad Request" },
}));

await mock.module("@/api/auth/client", () => ({
  authClient: { twoFactor: { enable, verifyTotp, verifyBackupCode } },
}));
await mock.module("react-qr-code", () => ({
  default: ({ value }: { value: string }) => <svg data-testid="setup-qr" data-value={value} />,
}));

const { SecondFactor } = await import("./second-factor");

afterEach(() => {
  cleanup();
  enable.mockClear();
  verifyTotp.mockClear();
  verifyBackupCode.mockClear();
});

async function enroll() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <SecondFactor enrollment onCancel={() => {}} cancelLabel="Cancel" />
    </QueryClientProvider>,
  );
  expect(view.queryByTestId("setup-qr")).toBeNull();
  fireEvent.change(view.getByLabelText("Current password"), { target: { value: "password" } });
  fireEvent.click(view.getByRole("button", { name: "Set up authenticator" }));
  await view.findByLabelText("Authenticator code");
  return view;
}

test("enrollment passes the full TOTP URI to the local QR renderer and keeps recovery options", async () => {
  const view = await enroll();

  expect(enable).toHaveBeenCalledWith({ password: "password" });
  expect(view.getByTestId("setup-qr").getAttribute("data-value")).toBe(setup.totpURI);
  expect(view.queryByLabelText("Authenticator setup key")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Can't scan? Use a setup key" }));
  expect(view.getByLabelText("Authenticator setup key")).toBe(
    view.getByDisplayValue("JBSWY3DPEHPK3PXP"),
  );
  fireEvent.click(view.getByRole("button", { name: "Hide setup key" }));
  expect(view.queryByLabelText("Authenticator setup key")).toBeNull();
  for (const code of setup.backupCodes) expect(view.queryByText(code)).toBeNull();
  const download = view.getByRole("link", { name: "Download backup codes" });
  expect(download.getAttribute("download")).toBe("substrate-backup-codes.txt");
  const content = decodeURIComponent(
    (download.getAttribute("href") ?? "").replace("data:text/plain;charset=utf-8,", ""),
  );
  expect(content).toBe(
    [
      "Substrate backup codes",
      "",
      "Keep these codes in a safe place. Do not share them.",
      "Use a code to sign in if you lose access to your authenticator. Each code works once.",
      "",
      ...setup.backupCodes,
      "",
    ].join("\n"),
  );
});

test("failed verification keeps the QR and backup codes available for another attempt", async () => {
  const view = await enroll();
  fireEvent.change(view.getByLabelText("Authenticator code"), { target: { value: "123456" } });
  fireEvent.click(view.getByRole("button", { name: "Verify" }));

  expect((await view.findByRole("alert")).textContent).toContain(
    "We couldn’t complete this action. Please try again.",
  );
  expect(verifyTotp).toHaveBeenCalledWith({ code: "123456" });
  expect(view.getByTestId("setup-qr").getAttribute("data-value")).toBe(setup.totpURI);
  expect(view.getByLabelText("Authenticator code")).toBe(view.getByDisplayValue("123456"));
  expect(view.getByRole("link", { name: "Download backup codes" }).getAttribute("href")).toContain(
    encodeURIComponent(setup.backupCodes.join("\n")),
  );
});

test("sign-in verification switches from authenticator to backup codes without enrolling", async () => {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <SecondFactor onCancel={() => {}} cancelLabel="Back to sign in" />
    </QueryClientProvider>,
  );
  fireEvent.change(view.getByLabelText("Authenticator code"), { target: { value: "123456" } });
  fireEvent.click(view.getByRole("button", { name: "Verify" }));
  await view.findByRole("alert");
  expect(verifyTotp).toHaveBeenCalledWith({ code: "123456" });
  fireEvent.click(view.getByRole("button", { name: "Use a backup code" }));
  expect(view.queryByRole("alert")).toBeNull();
  expect((view.getByLabelText("Backup code") as HTMLInputElement).value).toBe("");
  fireEvent.change(view.getByLabelText("Backup code"), { target: { value: "backup-one" } });
  fireEvent.click(view.getByRole("button", { name: "Verify" }));
  await view.findByRole("alert");
  expect(verifyBackupCode).toHaveBeenCalledWith({ code: "backup-one" });
  expect(enable).not.toHaveBeenCalled();
});
