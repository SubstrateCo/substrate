export interface SpecDepTrace {
  assets: Set<string>;
  apiPrefixes: Set<string>;
}

let activeTrace: SpecDepTrace | null = null;

export function startSpecTrace(): SpecDepTrace | null {
  if (!process.env.E2E_TRACE_DIR) return null;
  activeTrace = { assets: new Set(), apiPrefixes: new Set() };
  return activeTrace;
}

export function finishSpecTrace() {
  const trace = activeTrace;
  activeTrace = null;
  if (!trace) return null;
  return {
    assets: [...trace.assets].sort(),
    apiPrefixes: [...trace.apiPrefixes].sort(),
  };
}

export function recordTracedUrl(rawUrl: string) {
  if (!activeTrace) return;
  let pathname: string;
  try {
    pathname = rawUrl.startsWith("/") ? rawUrl.split("?")[0]! : new URL(rawUrl).pathname;
  } catch {
    return;
  }
  if (pathname.startsWith("/assets/")) {
    activeTrace.assets.add(pathname.slice(1));
    return;
  }
  if (pathname.startsWith("/api/v1/")) {
    const segment = pathname.slice("/api/v1/".length).split("/")[0];
    if (segment) activeTrace.apiPrefixes.add(segment);
  }
}
