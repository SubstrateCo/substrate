import { appProviders } from "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { FirstAgentChoice } = await import("./first-agent-choice");
const Providers = await appProviders();

test("onboarding offers an agent on this desktop and an external assistant as equals: neither is chosen first", () => {
  const { getAllByRole, getByRole } = render(
    <Providers>
      <FirstAgentChoice
        value={undefined}
        noHarness={false}
        error={undefined}
        onValueChange={() => {}}
      />
    </Providers>,
  );
  const options = getAllByRole("radio");
  expect(options).toHaveLength(2);
  for (const option of options) expect(option.getAttribute("aria-checked")).toBe("false");
  expect(getByRole("radio", { name: /On this computer/ })).toBeDefined();
  expect(getByRole("radio", { name: /An assistant you already use/ })).toBeDefined();
});
