// The question decision model. Rules only, pure functions, no database.
//
// A tree is an ordered list of questions. Each may have a `showIf` condition on
// EARLIER answers. The next question is the first unanswered one whose condition
// is true. A question can only appear when the answers it depends on allow it,
// so a contradiction is impossible by construction.

export type Rule = { q: string; op: "eq" | "neq" | "in"; value: string | string[] };
export type Condition = { all?: Rule[]; any?: Rule[] };
export type Question = { id: string; text: string; options: string[]; showIf?: Condition };
export type Content = { id: string; title: string; showIf?: Condition };
export type TreeDefinition = { questions: Question[]; content: Content[] };
export type Answers = Record<string, string>; // questionId -> chosen option

// A rule about an unanswered question is false.
function ruleHolds(rule: Rule, answers: Answers): boolean {
  const answer = answers[rule.q];
  if (answer === undefined) return false;
  if (rule.op === "eq") return answer === rule.value;
  if (rule.op === "neq") return answer !== rule.value;
  return Array.isArray(rule.value) && rule.value.includes(answer);
}

export function isVisible(showIf: Condition | undefined, answers: Answers): boolean {
  if (!showIf) return true;
  const all = (showIf.all ?? []).every((rule) => ruleHolds(rule, answers));
  const any = showIf.any ? showIf.any.some((rule) => ruleHolds(rule, answers)) : true;
  return all && any;
}

// The first question, in order, that is unanswered and visible. null = onboarding is complete.
export function nextQuestion(definition: TreeDefinition, answers: Answers): Question | null {
  for (const question of definition.questions) {
    if (answers[question.id] === undefined && isVisible(question.showIf, answers)) return question;
  }
  return null;
}

export function visibleContent(definition: TreeDefinition, answers: Answers): Content[] {
  return definition.content.filter((item) => isVisible(item.showIf, answers));
}

// Publish validation. Returns a list of problems. An empty list means the tree is safe.
// "Earlier questions only" is the rule that makes loops and dead ends impossible.
export function validateTree(input: unknown): string[] {
  const errors: string[] = [];
  const tree = input as Partial<TreeDefinition> | null;
  if (!tree || !Array.isArray(tree.questions) || tree.questions.length === 0) {
    return ['The tree needs a non-empty "questions" list.'];
  }
  if (tree.content !== undefined && !Array.isArray(tree.content)) {
    return ['"content" must be a list.'];
  }

  const seen = new Map<string, string[]>(); // id -> options, for questions seen so far

  const checkCondition = (owner: string, showIf: Condition | undefined) => {
    if (showIf === undefined) return;
    if (typeof showIf !== "object" || showIf === null || (!showIf.all && !showIf.any)) {
      errors.push(`${owner}: showIf needs "all" or "any".`);
      return;
    }
    for (const rule of [...(showIf.all ?? []), ...(showIf.any ?? [])]) {
      const options = seen.get(rule.q);
      if (!options) {
        errors.push(`${owner}: showIf refers to "${rule.q}", which is not an earlier question.`);
        continue;
      }
      if (!["eq", "neq", "in"].includes(rule.op)) {
        errors.push(`${owner}: unknown op "${rule.op}".`);
        continue;
      }
      if (rule.op === "in" && !Array.isArray(rule.value)) {
        errors.push(`${owner}: "in" needs a list of values.`);
        continue;
      }
      if (rule.op !== "in" && typeof rule.value !== "string") {
        errors.push(`${owner}: "${rule.op}" needs a single value.`);
        continue;
      }
      for (const value of Array.isArray(rule.value) ? rule.value : [rule.value]) {
        if (!options.includes(value)) {
          errors.push(`${owner}: "${value}" is not an option of "${rule.q}".`);
        }
      }
    }
  };

  for (const question of tree.questions) {
    if (typeof question?.id !== "string" || question.id === "") {
      errors.push("Every question needs an id.");
      continue;
    }
    const owner = `Question "${question.id}"`;
    if (seen.has(question.id)) errors.push(`${owner}: duplicate id.`);
    if (typeof question.text !== "string" || question.text === "") errors.push(`${owner}: text is missing.`);
    const options = Array.isArray(question.options) ? question.options : [];
    if (options.length === 0 || options.some((o) => typeof o !== "string")) {
      errors.push(`${owner}: options must be a non-empty list of strings.`);
    }
    // The condition is checked before this question is added to `seen`,
    // so a question can never depend on itself or on a later question.
    checkCondition(owner, question.showIf);
    seen.set(question.id, options);
  }

  const contentIds = new Set<string>();
  for (const item of tree.content ?? []) {
    if (typeof item?.id !== "string" || item.id === "") {
      errors.push("Every content item needs an id.");
      continue;
    }
    const owner = `Content "${item.id}"`;
    if (contentIds.has(item.id)) errors.push(`${owner}: duplicate id.`);
    contentIds.add(item.id);
    if (typeof item.title !== "string" || item.title === "") errors.push(`${owner}: title is missing.`);
    checkCondition(owner, item.showIf);
  }
  return errors;
}
