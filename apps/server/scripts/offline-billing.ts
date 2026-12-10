/** Empty overrides also prevent Bun from reloading local .env credentials in test servers. */
export const offlineBillingEnvironment = {
  STRIPE_SECRET_KEY: "",
  STRIPE_WEBHOOK_SECRET: "",
  STRIPE_SEAT_PRICE_ID: "",
  STRIPE_SANDBOX_E2E: "0",
  SUBSTRATE_DELETE_LOCKED_ORGANIZATIONS: "0",
};
