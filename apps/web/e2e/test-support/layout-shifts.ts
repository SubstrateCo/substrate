import { expect, type Page, type Request, type TestInfo } from "@playwright/test";

export interface AuditCoverage {
  route: string;
  readiness: boolean;
  interaction: string;
  complete: boolean;
  error: string | null;
}

interface Shift {
  value: number;
  startTime: number;
  hadRecentInput: boolean;
  lastInputTime: number;
  stage: string;
  sources: {
    selector: string | null;
    text: string | null;
    previousRect: object;
    currentRect: object;
  }[];
}

interface BrowserAudit {
  supported: boolean;
  stage: string;
  shifts: Shift[];
  marks: { stage: string; time: number }[];
}

declare global {
  interface Window {
    layoutShiftAudit: BrowserAudit;
  }
}

export async function startLayoutShiftAudit(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  const network = {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1_000_000) / 8,
    uploadThroughput: (750 * 1_000) / 8,
    connectionType: "cellular3g",
  } as const;
  await cdp.send("Network.emulateNetworkConditions", network);
  await page.addInitScript(() => {
    const audit: BrowserAudit = {
      supported: PerformanceObserver.supportedEntryTypes.includes("layout-shift"),
      stage: "navigation",
      shifts: [],
      marks: [],
    };
    window.layoutShiftAudit = audit;
    const selector = (node: Node | null) => {
      if (!(node instanceof Element)) return null;
      const parts: string[] = [];
      let element: Element | null = node;
      while (element && parts.length < 5) {
        if (element.id) {
          parts.unshift(`#${CSS.escape(element.id)}`);
          break;
        }
        const parent: Element | null = element.parentElement;
        const siblings = parent
          ? Array.from(parent.children).filter((child) => child.tagName === element?.tagName)
          : [];
        parts.unshift(
          `${element.tagName.toLowerCase()}${siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(element) + 1})` : ""}`,
        );
        element = parent;
      }
      return parts.join(" > ");
    };
    if (!audit.supported) return;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        // SAFETY: This observer subscribes only to layout-shift entries from the
        // trusted browser Performance API, whose layout-shift fields DOM types omit.
        const shift = entry as PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
          lastInputTime: number;
          sources?: {
            node: Node | null;
            previousRect: DOMRectReadOnly;
            currentRect: DOMRectReadOnly;
          }[];
        };
        audit.shifts.push({
          value: shift.value,
          startTime: shift.startTime,
          hadRecentInput: shift.hadRecentInput,
          lastInputTime: shift.lastInputTime,
          stage: audit.stage,
          sources: (shift.sources ?? []).map((source) => ({
            selector: selector(source.node),
            text: source.node?.textContent?.replace(/\s+/g, " ").trim().slice(0, 180) ?? null,
            previousRect: source.previousRect.toJSON(),
            currentRect: source.currentRect.toJSON(),
          })),
        });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });

  const pending = new Set<Request>();
  const errors: string[] = [];
  const requests: { path: string; status?: number; failure?: string }[] = [];
  let lastActivity = Date.now();
  const relevant = (request: Request) =>
    ["document", "stylesheet", "script", "font", "image", "xhr", "fetch"].includes(
      request.resourceType(),
    );
  page.on("request", (request) => {
    if (!relevant(request)) return;
    pending.add(request);
    lastActivity = Date.now();
  });
  page.on("requestfinished", (request) => {
    if (pending.delete(request)) lastActivity = Date.now();
  });
  page.on("requestfailed", (request) => {
    if (pending.delete(request)) lastActivity = Date.now();
    requests.push({ path: new URL(request.url()).pathname, failure: request.failure()?.errorText });
  });
  page.on("response", (response) => {
    requests.push({ path: new URL(response.url()).pathname, status: response.status() });
  });
  page.on("pageerror", (error) => errors.push(error.message));

  const mark = async (stage: string) =>
    page.evaluate((stage) => {
      const audit = window.layoutShiftAudit;
      audit.stage = stage;
      audit.marks.push({ stage, time: performance.now() });
    }, stage);

  const settle = async () => {
    expect(
      await page.evaluate(() => window.layoutShiftAudit.supported),
      "The browser supports layout-shift observation",
    ).toBe(true);
    await expect
      .poll(() => pending.size === 0 && Date.now() - lastActivity >= 700, {
        timeout: 45_000,
        message: "Cold-load resources and API requests reach a 700 ms quiet window",
      })
      .toBe(true);
    await page.evaluate(async () => {
      await document.fonts.ready;
      // A bounded observation window catches delayed paint, debounced controls and
      // shifts outside the 500 ms recent-input exclusion. This is not page readiness.
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await expect
      .poll(() => pending.size === 0 && Date.now() - lastActivity >= 700, {
        timeout: 45_000,
        message: "Delayed data requests finish and become quiet",
      })
      .toBe(true);
  };

  return {
    mark,
    settle,
    async attach(testInfo: TestInfo, coverage: AuditCoverage) {
      const audit = await page.evaluate(() => window.layoutShiftAudit).catch(() => null);
      const resources = await page
        .evaluate(() =>
          performance.getEntriesByType("resource").map((entry) => ({
            path: new URL(entry.name).pathname,
            start: entry.startTime,
            end: entry.startTime + entry.duration,
          })),
        )
        .catch(() => []);
      let cls = 0;
      let sessionValue = 0;
      let sessionStart = 0;
      let previous = 0;
      for (const shift of audit?.shifts ?? []) {
        if (shift.hadRecentInput) continue;
        if (shift.startTime - previous > 1_000 || shift.startTime - sessionStart > 5_000) {
          sessionStart = shift.startTime;
          sessionValue = 0;
        }
        sessionValue += shift.value;
        previous = shift.startTime;
        cls = Math.max(cls, sessionValue);
      }
      await testInfo.attach(`layout-shifts-${process.env.LAYOUT_SHIFT_AUDIT_PHASE ?? "before"}`, {
        contentType: "application/json",
        body: JSON.stringify(
          {
            phase: process.env.LAYOUT_SHIFT_AUDIT_PHASE ?? "before",
            viewport: page.viewportSize(),
            pathname: new URL(page.url()).pathname,
            cacheDisabled: true,
            serviceWorkersBypassed: true,
            network,
            resources,
            coverage,
            audit,
            cls,
            allShiftValue: audit?.shifts.reduce((sum, shift) => sum + shift.value, 0) ?? 0,
            recentInputShiftValue:
              audit?.shifts
                .filter((shift) => shift.hadRecentInput)
                .reduce((sum, shift) => sum + shift.value, 0) ?? 0,
            errors,
            requests,
            unfinishedRequests: [...pending].map((request) => new URL(request.url()).pathname),
          },
          null,
          2,
        ),
      });
      await cdp.detach();
    },
  };
}
