import { request } from "../test-support";
import {
  questionReady,
  questionsResponse,
  setQuestionCustom,
  toggleQuestionOption,
} from "./questions";
import { requestDeadline, requestOutcome } from "./requests";
import { describe, expect, test } from "bun:test";

describe("question answers", () => {
  const questions = [
    { id: "q1", header: "", question: "Pick", options: [], multiSelect: false, allowCustom: true },
    {
      id: "q2",
      header: "",
      question: "Pick all",
      options: [],
      multiSelect: true,
      allowCustom: true,
    },
  ];

  test("single-select replaces the choice and a typed answer replaces it", () => {
    const first = toggleQuestionOption(undefined, "A", false);
    expect(toggleQuestionOption(first, "B", false)).toEqual({ selected: ["B"], custom: "" });
    expect(setQuestionCustom(first, "Other", false)).toEqual({ selected: [], custom: "Other" });
  });

  test("multi-select toggles choices and keeps a typed answer beside them", () => {
    let draft = toggleQuestionOption(undefined, "A", true);
    draft = setQuestionCustom(draft, "Extra", true);
    draft = toggleQuestionOption(draft, "B", true);
    draft = toggleQuestionOption(draft, "A", true);
    expect(draft).toEqual({ selected: ["B"], custom: "Extra" });
  });

  test("only optional questions let the owner go on without an answer", () => {
    const required = questions[0]!;
    const optional = { ...required, optional: true };
    expect(questionReady(required, undefined)).toBe(false);
    expect(questionReady(required, { selected: [], custom: "  " })).toBe(false);
    expect(questionReady(required, { selected: ["A"], custom: "" })).toBe(true);
    expect(questionReady(optional, undefined)).toBe(true);
  });

  test("submits every question, trimming typed answers and leaving unanswered ones empty", () => {
    expect(
      questionsResponse(questions, { q2: { selected: ["A", "B"], custom: "  More  " } }),
    ).toEqual({ type: "questions", answers: { q1: [], q2: ["A", "B", "More"] } });
  });
});

describe("request deadlines and outcomes", () => {
  test("an undelivered approval keeps the chosen option label", () => {
    expect(
      requestOutcome(
        request({
          status: "undelivered",
          payload: {
            type: "approval",
            title: "Allow access?",
            detail: null,
            options: [{ id: "allow", label: "Allow once", style: "approve" }],
          },
          response: { type: "approval", optionId: "allow" },
        }),
      ),
    ).toEqual({
      tone: "expired",
      status: "Answered too late",
      detail: "The agent stopped waiting. Your answer: Allow once",
    });
  });

  test("undelivered questions keep all answers", () => {
    expect(
      requestOutcome(
        request({
          status: "undelivered",
          payload: { type: "questions", title: "Which?", questions: [] },
          response: { type: "questions", answers: { first: ["Blue", "Green"], next: ["Other"] } },
        }),
      ),
    ).toEqual({
      tone: "expired",
      status: "Answered too late",
      detail: "The agent stopped waiting. Your answer: Blue, Green, Other",
    });
  });

  test("blocking requests and proposals have deadlines; async questions wait for the owner", () => {
    expect(
      requestDeadline({ kind: "question", mode: "async", expiresAt: "2026-11-08T10:10:00Z" }),
    ).toBeNull();
    expect(
      requestDeadline({ kind: "proposal", mode: "async", expiresAt: "2026-11-08T10:10:00Z" }),
    ).toBe(Date.parse("2026-11-08T10:10:00Z"));
    expect(
      requestDeadline({ kind: "permission", mode: "blocking", expiresAt: "2026-11-08T10:10:00Z" }),
    ).toBe(Date.parse("2026-11-08T10:10:00Z"));
  });

  test("a decided proposal says how it ended", () => {
    const action = {
      tool: "reply",
      input: { body: "Hi", to: { conversationId: crypto.randomUUID() } },
    };
    expect(
      requestOutcome(
        request({
          kind: "proposal",
          status: "resolved",
          proposal: {
            action,
            actionHash: "h",
            outcome: { status: "declined" },
            deletedRecordIds: [],
          },
        }),
      ),
    ).toEqual({ tone: "declined", status: "Declined", detail: null });
    expect(
      requestOutcome(
        request({
          kind: "proposal",
          status: "resolved",
          proposal: {
            action,
            actionHash: "h",
            outcome: { status: "declined", reason: "target_deleted" },
            deletedRecordIds: [],
          },
        }),
      ).status,
    ).toBe("Dismissed · the record was deleted");
    expect(
      requestOutcome(
        request({
          kind: "proposal",
          status: "failed",
          proposal: {
            action,
            actionHash: "h",
            outcome: { status: "failed", error: "No access" },
            deletedRecordIds: [],
          },
        }),
      ),
    ).toEqual({
      tone: "failed",
      status: "Failed",
      detail: "Approved, but it did not run. No access",
    });
  });

  test("an answered question shows the answer", () => {
    expect(
      requestOutcome(
        request({
          status: "resolved",
          payload: {
            type: "questions",
            title: "Question",
            questions: [
              {
                id: "answer",
                header: "",
                question: "Which?",
                options: [],
                multiSelect: false,
                allowCustom: true,
              },
            ],
          },
          response: { type: "questions", answers: { answer: ["Blue"] } },
        }),
      ),
    ).toEqual({ tone: "answered", status: "Answered", detail: "Your answer: Blue" });
  });
});
