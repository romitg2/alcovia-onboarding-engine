"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import {
  nextQuestion,
  validateTree,
  visibleContent,
  type Answers,
  type TreeDefinition,
} from "@/server/engine/questions";
import { TreeVisualEditor } from "./tree-visual-editor";

// The question tree editor: a visual view and a JSON view of the same tree,
// live validation, a simulator, and publish.
export function TreeEditor({ initial, version }: { initial: unknown; version: number }) {
  const utils = trpc.useUtils();
  const [tree, setTree] = useState(initial as TreeDefinition);
  // While the JSON tab is open this holds its text. null means the visual tab is showing.
  const [jsonText, setJsonText] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [answers, setAnswers] = useState<Answers>({});
  const publish = trpc.admin.publishTree.useMutation({ onSuccess: () => utils.admin.tree.invalidate() });

  // The same rules the server applies on publish, run in the browser on every edit.
  const errors = jsonError ? [jsonError] : validateTree(tree);
  const valid = errors.length === 0;

  // Any edit restarts the simulation: old answers may not fit the new tree.
  function change(next: TreeDefinition) {
    setTree(next);
    setAnswers({});
  }

  function editJson(text: string) {
    setJsonText(text);
    try {
      change(JSON.parse(text));
      setJsonError(null);
    } catch (error) {
      setJsonError(`Not valid JSON: ${(error as Error).message}`);
    }
  }

  const question = simulating && valid ? nextQuestion(tree, answers) : null;
  const tab = (active: boolean) => (active ? "default" : "outline");

  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Button size="sm" variant={tab(jsonText === null)} disabled={!!jsonError} onClick={() => setJsonText(null)}>
            Visual
          </Button>
          <Button
            size="sm"
            variant={tab(jsonText !== null)}
            onClick={() => setJsonText(JSON.stringify(tree, null, 2))}
          >
            JSON
          </Button>
          <span className="text-sm text-muted-foreground">Published version: {version}</span>
        </div>

        {jsonText === null ? (
          <TreeVisualEditor tree={tree} onChange={change} />
        ) : (
          <Textarea
            className="font-mono text-xs"
            rows={24}
            value={jsonText}
            onChange={(e) => editJson(e.target.value)}
          />
        )}

        {valid ? (
          <p className="text-sm">Valid. No problems found.</p>
        ) : (
          <ul className="list-disc pl-5 text-sm text-destructive">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={!valid}
            onClick={() => {
              setSimulating(true);
              setAnswers({});
            }}
          >
            Simulate
          </Button>
          {/* The server validates again on publish, so a tampered request cannot skip the rules. */}
          <Button disabled={!valid || publish.isPending} onClick={() => publish.mutate({ definition: tree })}>
            Publish
          </Button>
          {publish.data && <span className="text-sm">Published as version {publish.data.version}.</span>}
          {publish.error && <span className="text-sm text-destructive">{publish.error.message}</span>}
        </div>
      </div>

      <div className="space-y-3 text-sm lg:sticky lg:top-4 lg:self-start" data-testid="simulator">
        <h3 className="font-semibold">Simulator</h3>
        {!simulating && <p className="text-muted-foreground">Press Simulate to click through the tree as a student.</p>}
        {simulating && !valid && <p className="text-muted-foreground">Fix the problems to simulate.</p>}
        {simulating && valid && (
          <>
            <ul>
              {Object.entries(answers).map(([id, value]) => (
                <li key={id}>
                  {id}: <strong>{value}</strong>
                </li>
              ))}
            </ul>
            {question ? (
              <div className="space-y-2">
                <p className="font-medium">{question.text}</p>
                <div className="flex flex-wrap gap-2">
                  {question.options.map((option) => (
                    <Button
                      key={option}
                      size="sm"
                      variant="outline"
                      onClick={() => setAnswers({ ...answers, [question.id]: option })}
                    >
                      {option}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div>
                <p className="font-medium">Onboarding complete. Content shown:</p>
                <ul className="list-disc pl-5">
                  {visibleContent(tree, answers).map((item) => (
                    <li key={item.id}>{item.title}</li>
                  ))}
                </ul>
                {visibleContent(tree, answers).length === 0 && <p className="text-muted-foreground">None.</p>}
              </div>
            )}
            <Button size="sm" variant="outline" onClick={() => setAnswers({})}>
              Restart
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
