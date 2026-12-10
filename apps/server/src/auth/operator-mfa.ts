import { z } from "zod";

const verifiedResponse = z.object({ token: z.string() });

export function createOperatorMfaRecorder(verify: (token: string) => Promise<void>) {
  return async (input: {
    returned: unknown;
    newSession: { session: { token: string } } | null;
  }) => {
    const verified = verifiedResponse.safeParse(input.returned);
    if (!verified.success) return;
    // Enrollment rotates the cookie but its JSON response names the replaced session.
    const token = input.newSession?.session.token ?? verified.data.token;
    await verify(token);
  };
}
