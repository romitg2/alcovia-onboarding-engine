import { expect, test } from "vitest";
import {
  isVisible,
  nextQuestion,
  validateTree,
  visibleContent,
  type Answers,
  type TreeDefinition,
} from "@/server/engine/questions";
import { SEED_TREE } from "@/server/seed";

const tree = SEED_TREE as TreeDefinition;

// Walk every possible answer path. Returns each finished path's answers.
function walk(definition: TreeDefinition, answers: Answers = {}, shown: string[] = []): { answers: Answers; shown: string[] }[] {
  const question = nextQuestion(definition, answers);
  if (!question) return [{ answers, shown }];
  // Whatever is shown must be allowed by the answers so far.
  expect(isVisible(question.showIf, answers)).toBe(true);
  expect(answers[question.id]).toBeUndefined();
  return question.options.flatMap((option) =>
    walk(definition, { ...answers, [question.id]: option }, [...shown, question.id]),
  );
}

test("every path of the seeded tree: nothing shown has a false showIf", () => {
  const paths = walk(tree);
  // 5 classes x (yes x 4 exams + no) x 3 business answers
  expect(paths).toHaveLength(5 * (4 + 1) * 3);

  for (const { answers, shown } of paths) {
    // No question is shown twice, and every path ends.
    expect(new Set(shown).size).toBe(shown.length);
    // Check again at the end: every shown question is still consistent with the final answers.
    for (const id of shown) {
      const question = tree.questions.find((q) => q.id === id)!;
      expect(isVisible(question.showIf, answers)).toBe(true);
    }
    for (const item of visibleContent(tree, answers)) {
      expect(isVisible(item.showIf, answers)).toBe(true);
    }
  }
});

test('"no" to exam prep never yields "Which exam?" or the exam planner', () => {
  const noPaths = walk(tree).filter((p) => p.answers.exam_prep === "no");
  expect(noPaths.length).toBeGreaterThan(0);
  for (const { answers, shown } of noPaths) {
    expect(shown).not.toContain("which_exam");
    expect(visibleContent(tree, answers).map((c) => c.id)).not.toContain("exam_planner");
  }
  const yesPaths = walk(tree).filter((p) => p.answers.exam_prep === "yes");
  for (const { answers, shown } of yesPaths) {
    expect(shown).toContain("which_exam");
    expect(visibleContent(tree, answers).map((c) => c.id)).toContain("exam_planner");
  }
});

test("questions come in order and stop with null", () => {
  expect(nextQuestion(tree, {})?.id).toBe("grade");
  expect(nextQuestion(tree, { grade: "10" })?.id).toBe("exam_prep");
  expect(nextQuestion(tree, { grade: "10", exam_prep: "no" })?.id).toBe("business_interest");
  expect(nextQuestion(tree, { grade: "10", exam_prep: "yes" })?.id).toBe("which_exam");
  expect(nextQuestion(tree, { grade: "10", exam_prep: "no", business_interest: "yes" })).toBeNull();
});

test("conditions: any, neq, in, and unanswered is false", () => {
  expect(isVisible({ any: [{ q: "a", op: "eq", value: "x" }, { q: "b", op: "eq", value: "y" }] }, { b: "y" })).toBe(true);
  expect(isVisible({ any: [{ q: "a", op: "eq", value: "x" }] }, { a: "z" })).toBe(false);
  expect(isVisible({ all: [{ q: "a", op: "neq", value: "x" }] }, { a: "z" })).toBe(true);
  expect(isVisible({ all: [{ q: "a", op: "neq", value: "x" }] }, {})).toBe(false);
  expect(isVisible({ all: [{ q: "a", op: "in", value: ["x", "y"] }] }, { a: "y" })).toBe(true);
  expect(isVisible({ all: [{ q: "a", op: "in", value: ["x", "y"] }] }, { a: "z" })).toBe(false);
});

test("the seeded tree is valid", () => {
  expect(validateTree(tree)).toEqual([]);
});

test("validation rejects a forward reference", () => {
  const bad = {
    questions: [
      { id: "a", text: "A?", options: ["yes", "no"], showIf: { all: [{ q: "b", op: "eq", value: "yes" }] } },
      { id: "b", text: "B?", options: ["yes", "no"] },
    ],
    content: [],
  };
  expect(validateTree(bad)).toEqual(['Question "a": showIf refers to "b", which is not an earlier question.']);
});

test("validation rejects a question that depends on itself", () => {
  const bad = {
    questions: [{ id: "a", text: "A?", options: ["yes"], showIf: { all: [{ q: "a", op: "eq", value: "yes" }] } }],
    content: [],
  };
  expect(validateTree(bad)).toHaveLength(1);
});

test("validation rejects a duplicate id", () => {
  const bad = {
    questions: [
      { id: "a", text: "A?", options: ["yes", "no"] },
      { id: "a", text: "A again?", options: ["yes", "no"] },
    ],
    content: [],
  };
  expect(validateTree(bad)).toEqual(['Question "a": duplicate id.']);
});

test("validation rejects an unknown option value, in questions and in content", () => {
  const bad = {
    questions: [
      { id: "a", text: "A?", options: ["yes", "no"] },
      { id: "b", text: "B?", options: ["x"], showIf: { all: [{ q: "a", op: "eq", value: "maybe" }] } },
    ],
    content: [{ id: "c", title: "C", showIf: { any: [{ q: "a", op: "in", value: ["yes", "never"] }] } }],
  };
  expect(validateTree(bad)).toEqual([
    'Question "b": "maybe" is not an option of "a".',
    'Content "c": "never" is not an option of "a".',
  ]);
});

test("validation rejects things that are not a tree", () => {
  expect(validateTree(null)).toHaveLength(1);
  expect(validateTree({ questions: [] })).toHaveLength(1);
  expect(validateTree({ questions: [{ id: "a", text: "A?", options: [] }] })).toHaveLength(1);
});
