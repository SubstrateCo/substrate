---
name: agent-evals
description: Use when planning, running, resuming, or inspecting agent evals in this repository. Covers Docker prerequisites and the experiment CLI.
---

# Agent evals

Run commands from the repository root. Get explicit user consent before executing evals (`run` or `resume`). Planning does not execute trials.

Use `bun run evals guidance` to read this guide from the CLI. Model discovery and size inspection use `bun run evals models` and `bun run evals size`.

Prerequisites: Docker with Compose, the local `substrate-agent-evals:1.4.4` image, and `EVALS_OPENCODE_AUTH` set to an absolute OpenCode auth JSON path for `sol`. For Claude models, use `EVALS_CLAUDE_CREDENTIALS` with an absolute credentials JSON path. Never print credentials.

Choose a unique label; replace `contacts-unique` below:

```sh
bun run evals plan --label contacts-unique --scenarios contact-from-conversation --models sol --seed 42
bun run evals status contacts-unique --trials
```

After consent, execute a planned or interrupted experiment with the same label:

```sh
bun run evals resume contacts-unique
```

Alternatively, start fresh with another unique label:

```sh
bun run evals run --label contacts-fresh-unique --scenarios contact-from-conversation --models sol --seed 42
```

Inspect results and artifact paths:

```sh
bun run evals status contacts-unique --artifacts
bun run evals results contacts-unique
bun run evals trace contacts-unique
bun run evals compare contacts-unique contacts-fresh-unique
```

Resume preserves source, settings, and seeds; source changes require a fresh label.
