"use client";

import { nextQuestion, visibleContent, type Answers, type Question, type TreeDefinition } from "@/server/engine/questions";

// One box in the drawing: a question with its outgoing branches, or the end of a path.
type Branch = { label: string; options: string[]; everyAnswer: boolean; child: Node };
type Node = { question: Question | null; content: string[]; branches: Branch[] };

// Build the drawing by walking the tree exactly as a student would, using the same
// nextQuestion() the app uses. Answers that lead to the same rest-of-path share one branch.
function build(tree: TreeDefinition, answers: Answers, depth = 0): Node {
  const question = nextQuestion(tree, answers);
  if (!question || depth > 20) {
    return { question: null, content: visibleContent(tree, answers).map((c) => c.title), branches: [] };
  }
  const groups: { options: string[]; child: Node; shape: string }[] = [];
  for (const option of question.options) {
    const child = build(tree, { ...answers, [question.id]: option }, depth + 1);
    const shape = JSON.stringify(child);
    const same = groups.find((g) => g.shape === shape);
    if (same) same.options.push(option);
    else groups.push({ options: [option], child, shape });
  }
  return {
    question,
    content: [],
    branches: groups.map((g) => {
      const everyAnswer = g.options.length === question.options.length;
      return { label: everyAnswer ? "any answer" : g.options.join(" / "), options: g.options, everyAnswer, child: g.child };
    }),
  };
}

type Props = {
  tree: TreeDefinition;
  selectedId: string | null;
  onSelect: (questionId: string) => void;
  // Add a question right after `parentId`, shown only for these answers (null = every answer).
  onAdd: (parentId: string, answers: string[] | null) => void;
};

// The question tree as a top-down flow. Click a question to edit it,
// or the + on a branch to add a question there.
export function TreeDiagram({ tree, selectedId, onSelect, onAdd }: Props) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-muted/30 p-4" data-testid="tree-diagram">
      <div className="mx-auto w-max">
        <NodeView node={build(tree, {})} selectedId={selectedId} onSelect={onSelect} onAdd={onAdd} />
      </div>
    </div>
  );
}

const line = "bg-foreground/30";

function NodeView({ node, selectedId, onSelect, onAdd }: { node: Node } & Omit<Props, "tree">) {
  if (!node.question) {
    return (
      <div className="rounded-full border border-dashed bg-background px-4 py-2 text-center text-xs">
        <div className="font-semibold">Onboarding complete</div>
        {node.content.map((title) => (
          <div key={title}>Shows: {title}</div>
        ))}
      </div>
    );
  }
  const { question, branches } = node;
  const last = branches.length - 1;
  return (
    <div className="flex flex-col items-center">
      <button
        onClick={() => onSelect(question.id)}
        className={`max-w-56 rounded-lg border bg-background px-3 py-2 text-left text-sm shadow-sm hover:border-foreground ${
          selectedId === question.id ? "border-foreground ring-2 ring-foreground/20" : ""
        }`}
      >
        <div className="font-mono text-xs text-muted-foreground">{question.id}</div>
        <div className="font-medium">{question.text}</div>
      </button>
      <div className={`h-4 w-px ${line}`} />
      <div className="flex items-start">
        {branches.map((branch, index) => (
          <div key={branch.label} className="relative flex flex-col items-center px-3">
            {/* The horizontal bar that joins sibling branches. */}
            {branches.length > 1 && (
              <div
                className={`absolute top-0 h-px ${line} ${
                  index === 0 ? "right-0 left-1/2" : index === last ? "right-1/2 left-0" : "inset-x-0"
                }`}
              />
            )}
            <div className={`h-4 w-px ${line}`} />
            <span className="flex items-center gap-1 rounded-full border bg-background py-0.5 pr-0.5 pl-2 text-xs">
              <span>{branch.label}</span>
              <button
                aria-label={`Add a question after ${question.id} when the answer is ${branch.label}`}
                title="Add a question on this branch"
                className="flex size-4 items-center justify-center rounded-full bg-foreground text-background hover:opacity-80"
                onClick={() => onAdd(question.id, branch.everyAnswer ? null : branch.options)}
              >
                +
              </button>
            </span>
            <div className={`h-4 w-px ${line}`} />
            <NodeView node={branch.child} selectedId={selectedId} onSelect={onSelect} onAdd={onAdd} />
          </div>
        ))}
      </div>
    </div>
  );
}
