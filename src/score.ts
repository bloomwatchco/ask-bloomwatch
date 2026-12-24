// v11.05: scores one answer against a question's expected result. Pure: the
// answer text and the lookups the model ran go in, a list of failed checks
// comes out. No model is asked to grade, so a score is repeatable and free.

export interface RanTool {
  name: string;
  input: Record<string, unknown>;
}

export interface ToolExpect {
  name: string;
  /** Inputs must satisfy this, on at least one call to the tool. */
  where?: (input: Record<string, unknown>) => boolean;
}

export interface EvalQuestion {
  id: number;
  ask: string;
  /** Every one of these lookups must have run. */
  tools?: ToolExpect[];
  /** No lookup at all: the question needs no data. */
  noTools?: boolean;
  /** Company IDs the answer must link, as /companies/ID. */
  mention?: string[];
  /** Company IDs the answer must not link. */
  avoid?: string[];
  /** Each must match the answer. */
  text?: RegExp[];
  /** None may match the answer. */
  avoidText?: RegExp[];
}

export function scoreAnswer(q: EvalQuestion, answer: string, ran: RanTool[]): string[] {
  const fails: string[] = [];
  if (q.noTools && ran.length > 0) fails.push(`ran ${ran.map((r) => r.name).join(", ")}, needed no lookup`);
  for (const t of q.tools ?? []) {
    if (!ran.some((r) => r.name === t.name && (t.where?.(r.input) ?? true))) fails.push(`no ${t.name} call with the right inputs`);
  }
  for (const id of q.mention ?? []) if (!answer.includes(`/companies/${id})`)) fails.push(`missing ${id}`);
  for (const id of q.avoid ?? []) if (answer.includes(`/companies/${id})`)) fails.push(`wrongly lists ${id}`);
  for (const re of q.text ?? []) if (!re.test(answer)) fails.push(`answer lacks ${re}`);
  for (const re of q.avoidText ?? []) if (re.test(answer)) fails.push(`answer has ${re}`);
  if (answer.trim() === "") fails.push("empty answer");
  return fails;
}
