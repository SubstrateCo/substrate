---
name: deep-research
description: Investigate complex topics from multiple angles, verify primary evidence, and deliver a cited report in Substrate Files. Use for broad surveys, multi-angle investigations, or exhaustive comparisons. Skip simple factual lookups.
license: Apache-2.0
metadata:
  author: Google Gemini
  origin: https://github.com/google-gemini/demolab/blob/main/skills/deep-research/SKILL.md
  version: "1.0.0"
  modifications: Substrate adapted the research scope, tool use, and report delivery.
---

# Deep Research

Act as lead researcher. Investigate independent questions in parallel when possible, then synthesize one grounded report.

## Workflow

1. **Orient.** Identify the owner's decision, constraints, time frame and permitted sources. Clarify only what would change the answer. For a narrow question, answer directly with `reply`. For an unfamiliar topic, use one quick search if permitted. Split broad topics into 3–5 distinct questions, or 2–3 on slower models.
2. **Gather in parallel.** Use temporary research subagents only when the runtime permits them and they can honor the same source restrictions. Otherwise investigate each question yourself. Give each track a distinct angle, time frame, source scope and a limit of 8–12 tool steps. Divide any tighter overall budget across tracks, including follow-ups. Only the lead saves and publishes results.
3. **Verify.** Read primary sources before citing them. Record links, publication and retrieval dates, and exact quotes or raw figures for key claims. Distinguish independent corroboration from repeated claims. When a track reaches its limit, return verified findings and gaps.
4. **Resolve gaps.** Review findings as they arrive. If most tracks finish and one stalls, cancel it when possible and proceed. Make one targeted follow-up pass for important gaps. Reserve independent verification for high-stakes or data-heavy reports.
5. **Synthesize.** Write in the owner's language. Use simple technical English for English reports. Lead with a two-sentence answer or recommendation. Compare evidence and tradeoffs with inline clickable citations. Add an **Unresolved** section for conflicts, missing data or limits on coverage.

## Source limits for every track

Use only supplied sources when the owner skips Exa. For public web research, use only the owner's selected Exa connection. Search with `web_search_exa` and read pages with `web_fetch_exa` or `crawling_exa`. Keep queries public and remove sensitive URL parameters. Never disclose private context without explicit authorization.

Default to six searches and twelve page reads across the whole report unless the owner requests more. Honor routine limits. Retry a failed read or search at most once within budget when safe. If access fails, disclose the gap and continue with supplied evidence. Never switch providers or start a paid research run.

## Deliver the report

For an inline answer or a routine summary, use `reply` directly. For a full report, use Substrate Files unless the owner requests another format:

1. Write UTF-8 Markdown under `reports/` inside your current working folder. Create the directory if needed. Use a dated filename such as `2026-12-27-battery-storage.md`. Resolve the file's absolute path from the actual working folder.
2. Call `upload_file` with a fresh UUID `requestId` and `files: [{ path, contentType: "text/markdown" }]`, using the absolute path. Use the returned `files[0].file` locator. The upload is temporary.
3. Call `create_files` with a new UUID `requestId`, the returned `file` locator unchanged and the filename alone as `name`. Default to My files (`parentFolderId: null`). For a requested folder, resolve its ID with `list_file_records`. Save to a shared folder or overwrite an existing report only at the owner's request.
4. After a successful save, use `reply` with the key finding and `@[file:<recordId>]`, substituting `records[0].recordId`. Never send a local path as a link.

If Files is unavailable or saving fails, say the report was not saved. Deliver it inline with `reply`, or use the uploaded locator in `reply.attachments` if the owner requested delivery to those readers. Respect pending approvals and the audience's access to the sources.
