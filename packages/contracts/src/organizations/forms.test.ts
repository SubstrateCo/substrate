import { invitationFormSchema } from "./forms";
import { expect, test } from "bun:test";

test("invitation forms reject values outside workspace roles", () => {
  for (const role of [null, undefined, "", "superadmin", {}, 1])
    expect(invitationFormSchema.safeParse({ email: "person@example.com", role }).success).toBe(
      false,
    );
  for (const role of ["owner", "admin", "member"] as const)
    expect(invitationFormSchema.parse({ email: " person@example.com ", role })).toEqual({
      email: "person@example.com",
      role,
    });
});
