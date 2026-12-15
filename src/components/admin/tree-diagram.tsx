"use client";

import { nextQuestion, visibleContent, type Answers, type Question, type TreeDefinition } from "@/server/engine/questions";

// One box in the drawing: a question with its outgoing branches, or the end of a path.
type Node = { question: Question | null; content: string[]; branches: { label: string; child: Node }[] };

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
    branches: groups.map((g) => ({
      label: g.options.length === question.options.length ? "any answer" : g.options.join(" / "),
      child: g.child,
    })),
  };
}

type Props = { tree: TreeDefinition; selectedId: string | null; onSelect: (questionId: string) => void };

// The question tree as a top-down flow. Click a question to edit it.
export function TreeDiagram({ tree, selectedId, onSelect }: Props) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-muted/30 p-4" data-testid="tree-diagram">
      <div className="mx-auto w-max">
        <NodeView node={build(tree, {})} selectedId={selectedId} onSelect={onSelect} />
      </div>
    </div>
  );
}

const line = "bg-foreground/30";

function NodeView({ node, selectedId, onSelect }: { node: Node } & Omit<Props, "tree">) {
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
            <span className="rounded-full border bg-background px-2 py-0.5 text-xs">{branch.label}</span>
            <div className={`h-4 w-px ${line}`} />
            <NodeView node={branch.child} selectedId={selectedId} onSelect={onSelect} />
          </div>
        ))}
      </div>
    </div>
  );
}
