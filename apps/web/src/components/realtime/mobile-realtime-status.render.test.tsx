import "@/components/test-support";
import { RealtimeMessageContext } from "@/components/realtime/realtime-container-context";
import { appProviders } from "@/components/test-support";
import { fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const media = { ...(await import("@/hooks/media/use-media-query")) };
await mock.module("@/hooks/media/use-media-query", () => ({ ...media, useMinWidth: () => false }));

const { MobileRealtimeStatus } = await import("./mobile-realtime-status");
const Providers = await appProviders();

test("connection details explain automatic recovery and disappear after reconnecting", async () => {
  function App({ message }: { message: string | null }) {
    return (
      <Providers>
        <RealtimeMessageContext value={message}>
          <MobileRealtimeStatus />
        </RealtimeMessageContext>
      </Providers>
    );
  }
  const view = render(<App message="Offline · Updates paused" />);
  try {
    expect(view.getByRole("status").textContent).toBe("Offline · Updates paused");
    fireEvent.click(view.getByRole("button", { name: "Offline · Updates paused" }));
    expect(
      await view.findByText("Live updates will resume automatically when the connection returns."),
    ).toBeTruthy();
    view.rerender(<App message={null} />);
    expect(view.queryByRole("button")).toBeNull();
    expect(view.queryByRole("dialog")).toBeNull();
    expect(view.getByRole("status").textContent).toBe("");
  } finally {
    view.unmount();
  }
});

test("workspace access failures do not promise automatic recovery", () => {
  const view = render(
    <Providers>
      <RealtimeMessageContext value="Live updates unavailable. Check workspace access.">
        <MobileRealtimeStatus />
      </RealtimeMessageContext>
    </Providers>,
  );
  try {
    fireEvent.click(
      view.getByRole("button", { name: "Live updates unavailable. Check workspace access." }),
    );
    expect(view.getByText("Check your workspace access before trying again.")).toBeTruthy();
    expect(
      view.queryByText("Live updates will resume automatically when the connection returns."),
    ).toBeNull();
  } finally {
    view.unmount();
  }
});
