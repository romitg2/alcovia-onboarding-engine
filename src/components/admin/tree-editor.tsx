"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { nextQuestion, visibleContent, type Answers, type TreeDefinition } from "@/server/engine/questions";

// JSON editor for the question tree, with validate, simulate and publish.
export function TreeEditor({ initial, version }: { initial: unknown; version: number }) {
  const utils = trpc.useUtils();
  const [text, setText] = useState(() => JSON.stringify(initial, null, 2));
  const [errors, setErrors] = useState<string[] | null>(null);
  const [simulated, setSimulated] = useState<TreeDefinition | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const validate = trpc.admin.validateTree.useMutation();
  const publish = trpc.admin.publishTree.useMutation({ onSuccess: () => utils.admin.tree.invalidate() });

  // Parse the text area. A JSON syntax error is reported like any other problem.
  function parse(): unknown | undefined {
    try {
      return JSON.parse(text);
    } catch (error) {
      setErrors([`Not valid JSON: ${(error as Error).message}`]);
      setSimulated(null);
      return undefined;
    }
  }

  // Ask the server to validate. Returns the tree only when it has no errors.
  async function check(): Promise<TreeDefinition | undefined> {
    const definition = parse();
    if (definition === undefined) return undefined;
    const result = await validate.mutateAsync({ definition });
    setErrors(result.errors);
    return result.errors.length === 0 ? (definition as TreeDefinition) : undefined;
  }

  async function startSimulation() {
    const definition = await check();
    setSimulated(definition ?? null);
    setAnswers({});
  }

  async function publishTree() {
    const definition = await check();
    if (definition) publish.mutate({ definition });
  }

  const question = simulated ? nextQuestion(simulated, answers) : null;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">Published version: {version}</p>
        <Textarea className="font-mono text-xs" rows={24} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex gap-2">
          <Button variant="outline" onClick={check} disabled={validate.isPending}>
            Validate
          </Button>
          <Button variant="outline" onClick={startSimulation} disabled={validate.isPending}>
            Simulate
          </Button>
          <Button onClick={publishTree} disabled={publish.isPending}>
            Publish
          </Button>
        </div>
        {errors && errors.length === 0 && <p className="text-sm">Valid. No problems found.</p>}
        {errors && errors.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-destructive">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        )}
        {publish.data && <p className="text-sm">Published as version {publish.data.version}.</p>}
        {publish.error && <p className="text-sm text-destructive">{publish.error.message}</p>}
      </div>

      <div className="space-y-3 text-sm">
        <h3 className="font-semibold">Simulator</h3>
        {!simulated && <p className="text-muted-foreground">Press Simulate to click through the tree as a student.</p>}
        {simulated && (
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
                  {visibleContent(simulated, answers).map((item) => (
                    <li key={item.id}>{item.title}</li>
                  ))}
                </ul>
                {visibleContent(simulated, answers).length === 0 && <p className="text-muted-foreground">None.</p>}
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
