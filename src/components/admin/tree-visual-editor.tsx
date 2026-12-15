"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  validateTree,
  type Condition,
  type Content,
  type Question,
  type Rule,
  type TreeDefinition,
} from "@/server/engine/questions";
import { TreeDiagram } from "./tree-diagram";

type Props = { tree: TreeDefinition; onChange: (tree: TreeDefinition) => void };

const OP_LABELS: Record<Rule["op"], string> = { eq: "is", neq: "is not", in: "is one of" };

// A plain-words summary of a condition, e.g. "exam_prep is yes".
function describe(showIf: Condition | undefined): string {
  if (!showIf) return "";
  const rules = showIf.all ?? showIf.any ?? [];
  const parts = rules.map(
    (r) => `${r.q} ${OP_LABELS[r.op]} ${Array.isArray(r.value) ? r.value.join(" / ") : r.value}`,
  );
  return parts.join(showIf.all ? " and " : " or ");
}

// The question tree as a diagram plus an editable list. Every edit produces a new tree
// object, which the parent validates and can publish. The JSON tab shows the same data.
export function TreeVisualEditor({ tree, onChange }: Props) {
  const questions = tree.questions ?? [];
  const content = tree.content ?? [];
  const setQuestions = (next: Question[]) => onChange({ ...tree, questions: next, content });
  const setContent = (next: Content[]) => onChange({ ...tree, questions, content: next });

  const updateQuestion = (index: number, patch: Partial<Question>) =>
    setQuestions(questions.map((q, i) => (i === index ? { ...q, ...patch } : q)));

  // Renaming a question also renames it inside every condition that refers to it.
  function renameQuestion(index: number, id: string) {
    const oldId = questions[index].id;
    const fix = <T extends { showIf?: Condition }>(item: T): T => {
      if (!item.showIf) return item;
      const swap = (rules?: Rule[]) => rules?.map((r) => (r.q === oldId ? { ...r, q: id } : r));
      return { ...item, showIf: { ...item.showIf, all: swap(item.showIf.all), any: swap(item.showIf.any) } };
    };
    onChange({
      questions: questions.map((q, i) => (i === index ? { ...q, id } : fix(q))),
      content: content.map(fix),
    });
  }

  // Which question is open for editing. Chosen by clicking a box in the diagram or a row below.
  const [selected, setSelected] = useState<number | null>(null);

  function moveQuestion(index: number, by: -1 | 1) {
    const next = [...questions];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setQuestions(next);
    if (selected === index) setSelected(index + by);
    else if (selected === index + by) setSelected(index);
  }

  // The first "question_N" id that is not taken yet.
  function freshId(): string {
    let n = questions.length + 1;
    while (questions.some((q) => q.id === `question_${n}`)) n++;
    return `question_${n}`;
  }

  // Add a question from the diagram: it goes right after its parent and is tied to the
  // branch that was clicked. On an "any answer" branch of a conditional question, the rule
  // "parent was answered" keeps the new question on that path only.
  function addOnBranch(parentId: string, answers: string[] | null) {
    const index = questions.findIndex((q) => q.id === parentId);
    const parent = questions[index];
    const values = answers ?? (parent.showIf ? parent.options : null);
    const rule: Rule | null =
      values === null
        ? null
        : values.length === 1
          ? { q: parentId, op: "eq", value: values[0] }
          : { q: parentId, op: "in", value: values };
    const added: Question = {
      id: freshId(),
      text: "New question",
      options: ["yes", "no"],
      ...(rule ? { showIf: { all: [rule] } } : {}),
    };
    setQuestions([...questions.slice(0, index + 1), added, ...questions.slice(index + 1)]);
    setSelected(index + 1);
  }

  // The diagram is drawn from a valid tree only: an invalid one may not describe a real flow.
  const drawable = validateTree(tree).length === 0;

  return (
    <div className="space-y-6">
      {drawable ? (
        <TreeDiagram
          tree={tree}
          selectedId={selected === null ? null : (questions[selected]?.id ?? null)}
          onSelect={(id) => setSelected(questions.findIndex((q) => q.id === id))}
          onAdd={addOnBranch}
        />
      ) : (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          The diagram comes back once the problems listed below are fixed.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Click a question to edit it, or the + on a branch to add a question there. A question hidden on every path is in the list only.
      </p>
      <div className="space-y-2">
        {questions.map((question, index) => {
          const expanded = selected === index;
          return (
            <div
              key={index}
              data-testid={`question-${index}`}
              className={`rounded-lg border p-3 ${expanded ? "border-foreground" : ""}`}
            >
              {/* The header row is always visible. Click it to open or close the question. */}
              <div className="flex items-center gap-2">
                <button
                  className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
                  onClick={() => setSelected(expanded ? null : index)}
                >
                  <Badge variant="secondary">{index + 1}</Badge>
                  <span className="font-mono text-xs">{question.id}</span>
                  <span className="truncate">{question.text}</span>
                  {question.showIf && <Badge variant="outline">only if {describe(question.showIf)}</Badge>}
                </button>
                <Button size="sm" variant="outline" disabled={index === 0} onClick={() => moveQuestion(index, -1)}>
                  ↑
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={index === questions.length - 1}
                  onClick={() => moveQuestion(index, 1)}
                >
                  ↓
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQuestions(questions.filter((_, i) => i !== index));
                    setSelected(null);
                  }}
                >
                  Delete
                </Button>
              </div>

              {expanded && (
                <div className="mt-3 space-y-2">
                  <Input
                    aria-label="Question id"
                    className="w-44 font-mono text-xs"
                    value={question.id}
                    onChange={(e) => renameQuestion(index, e.target.value)}
                  />
                  <Input
                    aria-label="Question text"
                    value={question.text}
                    onChange={(e) => updateQuestion(index, { text: e.target.value })}
                  />
                  <Options options={question.options ?? []} onChange={(options) => updateQuestion(index, { options })} />
                  <ConditionEditor
                    showIf={question.showIf}
                    // Only earlier questions can be used: that is what rules out loops and contradictions.
                    available={questions.slice(0, index)}
                    onChange={(showIf) => updateQuestion(index, { showIf })}
                  />
                </div>
              )}
            </div>
          );
        })}
        <Button
          variant="outline"
          title="Adds a question at the end, shown on every path"
          onClick={() => {
            setQuestions([
              ...questions,
              { id: freshId(), text: "New question", options: ["yes", "no"] },
            ]);
            setSelected(questions.length); // open the new question straight away
          }}
        >
          Add question at the end
        </Button>
      </div>

      <div className="space-y-3">
        <h3 className="font-semibold">Content shown after onboarding</h3>
        {content.map((item, index) => {
          const update = (patch: Partial<Content>) =>
            setContent(content.map((c, i) => (i === index ? { ...c, ...patch } : c)));
          return (
            <div key={index} data-testid={`content-${index}`} className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Content id"
                  className="w-44 font-mono text-xs"
                  value={item.id}
                  onChange={(e) => update({ id: e.target.value })}
                />
                <Input aria-label="Content title" value={item.title} onChange={(e) => update({ title: e.target.value })} />
                <Button size="sm" variant="outline" onClick={() => setContent(content.filter((_, i) => i !== index))}>
                  Delete
                </Button>
              </div>
              <ConditionEditor showIf={item.showIf} available={questions} onChange={(showIf) => update({ showIf })} />
            </div>
          );
        })}
        <Button
          variant="outline"
          onClick={() => setContent([...content, { id: `content_${content.length + 1}`, title: "New content" }])}
        >
          Add content
        </Button>
      </div>
    </div>
  );
}

// Answer options as chips, with a box to add one.
function Options({ options, onChange }: { options: string[]; onChange: (options: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const value = draft.trim();
    if (value && !options.includes(value)) onChange([...options, value]);
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Options:</span>
      {options.map((option) => (
        <Badge key={option} variant="outline" className="gap-1">
          {option}
          <button aria-label={`Remove option ${option}`} onClick={() => onChange(options.filter((o) => o !== option))}>
            ×
          </button>
        </Badge>
      ))}
      <Input
        aria-label="New option"
        className="h-7 w-32"
        placeholder="Add option"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

// "Show only if": a list of rules joined by "all" or "any".
function ConditionEditor({
  showIf,
  available,
  onChange,
}: {
  showIf: Condition | undefined;
  available: Question[];
  onChange: (showIf: Condition | undefined) => void;
}) {
  const mode: "all" | "any" = showIf?.any && !showIf.all ? "any" : "all";
  const rules = showIf?.[mode] ?? [];
  const setRules = (next: Rule[], nextMode = mode) => onChange(next.length ? { [nextMode]: next } : undefined);
  const updateRule = (index: number, rule: Rule) => setRules(rules.map((r, i) => (i === index ? rule : r)));
  const select = "rounded-md border px-2 py-1 text-sm";

  // The visual editor handles one group of rules. A tree with both is edited in the JSON tab.
  if (showIf?.all && showIf.any) {
    return <p className="text-sm text-muted-foreground">Mixed all/any condition: edit it in the JSON tab.</p>;
  }

  return (
    <div className="space-y-2 text-sm">
      {rules.length === 0 ? (
        <span className="text-muted-foreground">Always shown. </span>
      ) : (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Show only if</span>
          <select
            aria-label="Match"
            className={select}
            value={mode}
            onChange={(e) => setRules(rules, e.target.value as "all" | "any")}
          >
            <option value="all">all of these are true</option>
            <option value="any">any of these is true</option>
          </select>
          <span className="text-xs text-muted-foreground">({describe(showIf)})</span>
        </div>
      )}

      {rules.map((rule, index) => {
        const options = available.find((q) => q.id === rule.q)?.options ?? [];
        const values = Array.isArray(rule.value) ? rule.value : [rule.value];
        return (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Depends on question"
              className={select}
              value={rule.q}
              onChange={(e) => {
                const first = available.find((q) => q.id === e.target.value)?.options[0] ?? "";
                updateRule(index, { q: e.target.value, op: rule.op, value: rule.op === "in" ? [first] : first });
              }}
            >
              {/* Keep a broken reference visible so the admin can see and fix it. */}
              {!available.some((q) => q.id === rule.q) && <option value={rule.q}>{rule.q} (not earlier)</option>}
              {available.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.id}
                </option>
              ))}
            </select>
            <select
              aria-label="Comparison"
              className={select}
              value={rule.op}
              onChange={(e) => {
                const op = e.target.value as Rule["op"];
                updateRule(index, { ...rule, op, value: op === "in" ? values : (values[0] ?? "") });
              }}
            >
              <option value="eq">is</option>
              <option value="neq">is not</option>
              <option value="in">is one of</option>
            </select>
            {rule.op === "in" ? (
              options.map((option) => (
                <label key={option} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={values.includes(option)}
                    onChange={(e) =>
                      updateRule(index, {
                        ...rule,
                        value: e.target.checked ? [...values, option] : values.filter((v) => v !== option),
                      })
                    }
                  />
                  {option}
                </label>
              ))
            ) : (
              <select
                aria-label="Answer"
                className={select}
                value={values[0] ?? ""}
                onChange={(e) => updateRule(index, { ...rule, value: e.target.value })}
              >
                {!options.includes(values[0] ?? "") && <option value={values[0] ?? ""}>{values[0]} (not an option)</option>}
                {options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            )}
            <Button size="sm" variant="outline" onClick={() => setRules(rules.filter((_, i) => i !== index))}>
              Remove
            </Button>
          </div>
        );
      })}

      {available.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            setRules([...rules, { q: available[0].id, op: "eq", value: available[0].options[0] ?? "" }])
          }
        >
          Add condition
        </Button>
      )}
    </div>
  );
}
