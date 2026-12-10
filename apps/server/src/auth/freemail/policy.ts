import { APIError } from "better-auth/api";
import { domainToASCII } from "node:url";

export function createFreemailPolicy() {
  let domains = new Set<string>();
  return {
    replace(this: void, list: string[]) {
      domains = new Set(list);
    },
    check(this: void, email: string) {
      let domain = domainToASCII(
        email
          .slice(email.lastIndexOf("@") + 1)
          .trim()
          .toLowerCase(),
      ).replace(/\.$/, "");
      while (domain.includes(".")) {
        if (domains.has(domain))
          throw new APIError("FORBIDDEN", {
            code: "EMAIL_DOMAIN_NOT_ALLOWED",
            message: "Use an email address from an allowed domain.",
          });
        domain = domain.slice(domain.indexOf(".") + 1);
      }
    },
  };
}
