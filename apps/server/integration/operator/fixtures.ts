import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import { provisionVerifiedAccount } from "../test-support/auth";
import { testClientHeaders } from "../test-support/client-ip";
import { appOrigin } from "../test-support/environment";
import { test as base } from "../test-support/fixtures";
import { Mailpit } from "../test-support/mailpit";
import { expect, type APIRequestContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

export function setOperatorRole(email: string, role: "operator" | "user") {
  const script = `
    import { createDatabase } from "@substrate/database/trusted";
    import { user } from "@substrate/database/schema";
    import { eq } from "drizzle-orm";
    const connectionString = process.env.INTEGRATION_DATABASE_URL;
    if (!connectionString || !new URL(connectionString).pathname.endsWith("_e2e_test"))
      throw new Error("Operator fixtures require a dedicated integration database.");
    const { email, role } = JSON.parse(process.env.OPERATOR_INPUT);
    const { db, close } = createDatabase({ connectionString, maxConnections: 1 });
    try {
      const rows = await db.update(user).set({ role }).where(eq(user.email, email)).returning();
      if (rows.length !== 1) throw new Error("The fixture account does not exist.");
    } finally {
      await close();
    }
  `;
  execFileSync("bun", ["-e", script], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: { ...process.env, OPERATOR_INPUT: JSON.stringify({ email, role }) },
    stdio: ["ignore", "inherit", "inherit"],
  });
}

function totp(uri: string) {
  const secret = new URL(uri).searchParams.get("secret");
  if (!secret) throw new Error("The enrollment response has no TOTP secret.");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = secret
    .toUpperCase()
    .replace(/=+$/, "")
    .split("")
    .map((character) => {
      const index = alphabet.indexOf(character);
      if (index < 0) throw new Error("Invalid TOTP secret.");
      return index.toString(2).padStart(5, "0");
    })
    .join("");
  const key = Buffer.from(
    Array.from({ length: Math.floor(bits.length / 8) }, (_, index) =>
      Number.parseInt(bits.slice(index * 8, index * 8 + 8), 2),
    ),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1]! & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

type Operator = {
  id: string;
  request: APIRequestContext;
  email: string;
  password: string;
  verifyMfa: () => Promise<void>;
};

export const test = base.extend<{
  operator: Operator;
  operatorMfa: boolean;
  operatorAccount: (mfa?: boolean) => Promise<Operator>;
}>({
  operatorMfa: [true, { option: true }],
  operatorAccount: async ({ playwright, apiURL }, use) => {
    const contexts: APIRequestContext[] = [];
    const create = async (mfa = true): Promise<Operator> => {
      const request = await playwright.request.newContext({
        baseURL: apiURL,
        extraHTTPHeaders: { ...testClientHeaders(), [apiProtocolHeader]: String(apiProtocol) },
      });
      contexts.push(request);
      const suffix = randomUUID();
      const account = {
        name: "Operator",
        email: `operator-${suffix}@example.test`,
        password: `Integration-${suffix}!`,
      };
      await provisionVerifiedAccount({ request }, new Mailpit(request), account);
      setOperatorRole(account.email, "operator");
      const identity = await request.get("/api/v1/operator/me");
      expect(identity.status()).toBe(200);
      const { data }: { data: { user: { id: string } } } = await identity.json();
      let totpURI: string | undefined;
      const verifyMfa = async () => {
        if (!totpURI) {
          const enabled = await request.post("/api/auth/two-factor/enable", {
            headers: { origin: appOrigin },
            data: { password: account.password },
          });
          expect(enabled.ok(), "The operator enrolls a second factor").toBe(true);
          const enrollment: { totpURI: string } = await enabled.json();
          totpURI = enrollment.totpURI;
        }
        const verified = await request.post("/api/auth/two-factor/verify-totp", {
          headers: { origin: appOrigin },
          data: { code: totp(totpURI) },
        });
        expect(verified.ok(), "The operator verifies a second factor").toBe(true);
        const me = await request.get("/api/v1/operator/me");
        expect(me.status()).toBe(200);
        expect((await me.json()).data, "Successful MFA admits the operator session").toMatchObject({
          twoFactorEnabled: true,
          mfaVerified: true,
        });
      };
      if (mfa) await verifyMfa();
      return {
        id: data.user.id,
        request,
        email: account.email,
        password: account.password,
        verifyMfa,
      };
    };
    try {
      await use(create);
    } finally {
      await Promise.all(contexts.map((request) => request.dispose()));
    }
  },
  operator: async ({ operatorAccount, operatorMfa }, use) =>
    use(await operatorAccount(operatorMfa)),
});
