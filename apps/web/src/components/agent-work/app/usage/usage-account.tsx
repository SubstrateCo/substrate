import type { HarnessAuthAccount } from "@substrate/contracts/harness-runtime";

/** Native account details describe the current login only, never historical turns. */
export function UsageAccount({ accounts }: { accounts: HarnessAuthAccount[] }) {
  const active = accounts.filter((account) => account.active !== false);
  const labels = active
    .filter((account) => active.length === 1 || account.active)
    .map((account) => account.email || account.name || account.label)
    .filter(Boolean);
  if (!labels.length) return null;
  const label = `Signed in: ${labels.join(", ")}`;
  return (
    <span className="min-w-0 truncate text-xs text-muted-foreground" title={label}>
      {label}
    </span>
  );
}
