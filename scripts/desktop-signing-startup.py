"""Compare isolated, logged-out startup of two macOS packages on one runner."""

import json
import os
from pathlib import Path
import signal
import statistics
import subprocess
import sys
import time


def main():
    if sys.platform != "darwin":
        raise SystemExit("This check requires macOS and both packaged apps.")

    root = Path(__file__).resolve().parent.parent
    output = root / "apps/desktop/release/signing-startup"
    output.mkdir(parents=True, exist_ok=True)
    packages = {
        "ad-hoc": root / "apps/desktop/release-ad-hoc/mac-arm64/Substrate.app",
        "signed": root / "apps/desktop/release/mac-arm64/Substrate.app",
    }
    results = []
    report = output / "results.json"
    for round_number in range(6):
        # One warm-up per package, then five measured launches; alternate order.
        order = list(packages) if round_number % 2 == 0 else list(reversed(packages))
        for kind in order:
            test_id = f"signing-{os.getpid()}-{kind}-{round_number}"
            profile = Path.home() / "Library/Application Support/Substrate/tests" / test_id
            timing_path = profile / "timing.log"
            executable = packages[kind] / "Contents/MacOS/Substrate"
            env = {**os.environ, "SUBSTRATE_TEST_ID": test_id}
            env.pop("ELECTRON_RUN_AS_NODE", None)
            with (output / f"{test_id}.log").open("w") as log:
                started = time.monotonic()
                process = subprocess.Popen(
                    [str(executable), "--desktop-smoke-test"],
                    env=env,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
                try:
                    while time.monotonic() - started < 30:
                        if process.poll() is not None:
                            raise RuntimeError(f"{kind} exited before startup: {process.returncode}")
                        if timing_path.exists():
                            events = [
                                json.loads(line)
                                for line in timing_path.read_text().splitlines()
                                if line.endswith("}")
                            ]
                            ready = next(
                                (e for e in events if e["event"] == "window-ready"), None
                            )
                            loaded = next(
                                (e for e in events if e["event"] == "page-loaded"), None
                            )
                            if ready and loaded:
                                results.append({
                                    "package": kind,
                                    "round": round_number,
                                    "warmup": round_number == 0,
                                    "window_ready_ms": ready["msSinceStart"],
                                    "page_loaded_ms": loaded["msSinceStart"],
                                    "observed_startup_ms": round(
                                        (time.monotonic() - started) * 1000
                                    ),
                                })
                                (output / f"{test_id}-timing.log").write_text(
                                    timing_path.read_text()
                                )
                                break
                        time.sleep(0.05)
                    else:
                        subprocess.run(
                            ["/usr/bin/sample", str(process.pid), "1", "1", "-file",
                             str(output / f"{test_id}-sample.txt")],
                            stdout=log, stderr=subprocess.STDOUT, timeout=15, check=False,
                        )
                        subprocess.run(
                            ["/bin/ps", "-axo", "pid,ppid,pgid,state,etime,command"],
                            stdout=log, stderr=subprocess.STDOUT, timeout=5, check=False,
                        )
                        raise RuntimeError(f"{kind} did not show and load a window within 30s")
                finally:
                    if timing_path.exists():
                        (output / f"{test_id}-timing.log").write_text(timing_path.read_text())
                    # Confine cleanup to this launch's process group.
                    try:
                        os.killpg(process.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait(timeout=5)
                    report.write_text(json.dumps({"launches": results}, indent=2))

    medians = {
        kind: {
            metric: statistics.median(
                result[metric]
                for result in results
                if result["package"] == kind and not result["warmup"]
            )
            for metric in ("window_ready_ms", "page_loaded_ms", "observed_startup_ms")
        }
        for kind in packages
    }
    summary = {
        "conditions": "Same runner/source; fresh logged-out profile each launch; OS cache warm. "
        "No download quarantine, Gatekeeper first-open timing, authenticated workflows, "
        "media capture, agent workloads, or steady-state CPU measurement.",
        "launches": results,
        "medians_ms": medians,
        "window_ready_delta_ms": medians["signed"]["window_ready_ms"]
        - medians["ad-hoc"]["window_ready_ms"],
    }
    report.write_text(json.dumps(summary, indent=2))
    print(json.dumps(summary, indent=2))
    step_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if step_summary:
        with open(step_summary, "a") as file:
            file.write("## Signed macOS startup comparison\n\n```json\n")
            file.write(json.dumps(summary, indent=2))
            file.write("\n```\n")


if __name__ == "__main__":
    main()
