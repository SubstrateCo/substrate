# Agent evals

Run all commands from the repository root. Get explicit user consent before
`run` or `resume`; planning does not execute trials.

```sh
bun run evals guidance
bun run evals models
```

## Setup and model selection

Install Docker with Compose and start Docker. For OpenCode or Claude, build the local image once,
replacing both placeholders with exact installed/reviewed harness versions
(not `latest`):

```sh
docker build --build-arg CLAUDE_CODE_VERSION=<exact-version> --build-arg OPENCODE_VERSION=<exact-version> -t substrate-agent-evals:1.4.4 tooling/agent-evals/docker
```

Set `EVALS_OPENCODE_AUTH` to an absolute OpenCode auth JSON file path for
OpenCode targets. Set `EVALS_CLAUDE_CREDENTIALS` to an absolute Claude
credentials JSON file path for Claude targets. Never print or commit secrets.
For Codex targets, set `EVALS_CODEX_AUTH` to an absolute Codex `auth.json` path
and build the standalone Linux x64 Codex image:

```sh
docker build --target codex -t substrate-agent-evals:codex-0.180.0 tooling/agent-evals/docker
```

Codex does not need the standard `substrate-agent-evals:1.4.4` image.
The runner manages each trial's Compose services.

Select comma-separated target labels with `--models`, such as `--models sol,sonnet`.
`src/targets.ts` defines the harness and model IDs:

| Label         | Harness    | Model ID               |
| ------------- | ---------- | ---------------------- |
| `opus`        | `claude`   | `opus`                 |
| `sonnet`      | `claude`   | `sonnet`               |
| `sol`         | `opencode` | `openai/gpt-6.1-sol`   |
| `terra`       | `opencode` | `openai/gpt-6.1-terra` |
| `codex-sol`   | `codex`    | `gpt-6.1-sol`          |
| `codex-terra` | `codex`    | `gpt-6.1-terra`        |

Use `--harness codex --models terra` (or `sol`) for Codex. Plans store the
canonical label `codex-terra` (or `codex-sol`). Without `--harness`,
`--models terra` and `--models sol` still select OpenCode. Canonical labels
also work directly, including mixed lists such as `--models terra,codex-terra`.
An explicit harness must match every selected target.

Results, trace and compare accept the same aliases with
`--harness codex --model terra`. These commands require `--model` when
`--harness` is supplied. Resume uses the targets saved in the plan.

## Focused experiment

Replace example labels with unique names. Plan, inspect, then execute after consent:

```sh
bun run evals plan --label contacts-unique --scenarios contact-duplicate-cleanup --models sol --seed 42
bun run evals status contacts-unique --trials
bun run evals resume contacts-unique
```

For questions that require inferring answers from related records, use
`--suite ontology` in place of `--scenarios contact-duplicate-cleanup`.

Inspect the experiment:

```sh
bun run evals status contacts-unique --artifacts
bun run evals results contacts-unique
bun run evals trace contacts-unique
```

To compare a change, create and execute a second experiment in one step:

```sh
bun run evals run --label contacts-fresh-unique --scenarios contact-duplicate-cleanup --models sol --seed 42
bun run evals compare contacts-unique contacts-fresh-unique
```

Resume preserves completed grades and restarts interrupted trials from scratch,
using the original settings and seeds. Failed grades are completed, not retried.
The source fingerprint includes uncommitted files; changed source requires a
fresh label or restoration.

The default ledger is `.runtime/evals/experiments/ledger.sqlite`; attempt artifacts
live in `ledger.sqlite.artifacts` beside it. Use `--store PATH` to change storage.
Drizzle migrations apply on open. For an unversioned or incompatible ledger,
keep the original files and select a new path with `--store`.
