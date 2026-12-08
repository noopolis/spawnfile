import { z } from "zod";

import { SpawnfileError } from "../shared/errors.js";

import { BROWSER_ORGANIZATION_LIMITS, POLICY_FILE_PATH, SIMFILE_IDENTIFIER_PATTERN_SOURCE } from "./limits.js";
import { decisionDraw, pickWeightedIndex } from "./random.js";

const identifierPattern = new RegExp(SIMFILE_IDENTIFIER_PATTERN_SOURCE, "u");
const decisionIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;

const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("set"),
    value: z.number().finite(),
    variable: z.string().regex(identifierPattern, "variable must be a Simfile identifier")
  }).strict(),
  z.object({
    network: z.string().min(1),
    room: z.string().min(1),
    text: z.string().min(1).max(BROWSER_ORGANIZATION_LIMITS.maxMessageTextLength),
    type: z.literal("say")
  }).strict(),
  z.object({ type: z.literal("wait") }).strict()
]);

const choiceSchema = z.object({ action: actionSchema, weight: z.number().finite().nonnegative() }).strict();

const decisionId = z.string().max(BROWSER_ORGANIZATION_LIMITS.maxDecisionIdLength)
  .regex(decisionIdPattern, "id must start with a letter or digit and use letters, digits, '.', '_', ':' or '-'");
const whenSchema = z.union([
  z.object({ variable: z.string().regex(identifierPattern), above: z.number().finite() }).strict(),
  z.object({ message: z.object({ network: z.string().min(1), room: z.string().min(1), from: z.string().min(1).optional() }).strict() }).strict()
]);
const scriptedDecisionSchema = z.object({
  agent: z.string().min(1),
  choices: z.array(choiceSchema).min(1).max(BROWSER_ORGANIZATION_LIMITS.maxChoicesPerDecision),
  id: decisionId,
  when: whenSchema.optional(),
  tick: z.number().int().nonnegative()
}).strict();
const mindDecisionSchema = z.object({
  type: z.literal("mind"),
  agent: z.string().min(1),
  id: decisionId,
  when: whenSchema.optional(),
  tick: z.number().int().nonnegative()
}).strict();
const policyDocumentSchema = z.object({
  decisions: z.array(z.unknown()).max(BROWSER_ORGANIZATION_LIMITS.maxDecisions),
  version: z.literal(1)
}).strict();

export type BrowserAgentAction = z.infer<typeof actionSchema>;
export type BrowserScriptedDecision = z.infer<typeof scriptedDecisionSchema>;
export type BrowserMindDecision = z.infer<typeof mindDecisionSchema>;
export type BrowserAgentDecision = BrowserScriptedDecision | BrowserMindDecision;
export interface BrowserAgentPolicy { version: 1; decisions: BrowserAgentDecision[] }

/** A mind decision is answered by the host. A scripted decision carries choices. */
export const isMindDecision = (decision: BrowserAgentDecision): decision is BrowserMindDecision =>
  "type" in decision && decision.type === "mind";

const fail = (message: string): never => {
  throw new SpawnfileError("validation_error", `Invalid ${POLICY_FILE_PATH}: ${message}`);
};

/** Parses and validates the authored policy document against the resolved agent ids. */
export const parseBrowserAgentPolicy = (source: string, agentIds: readonly string[]): BrowserAgentPolicy => {
  let document: unknown;
  try {
    document = JSON.parse(source);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  const result = policyDocumentSchema.safeParse(document);
  if (!result.success) {
    const issue = result.error.issues[0];
    return fail(`${issue.path.map(String).join(".") || "document"}: ${issue.message}`);
  }
  const decisions: BrowserAgentDecision[] = [];
  result.data.decisions.forEach((item, index) => {
    const mind = item !== null && typeof item === "object" && (item as { type?: unknown }).type === "mind";
    const parsed = (mind ? mindDecisionSchema : scriptedDecisionSchema).safeParse(item);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = ["decisions", String(index), ...issue.path.map(String)].join(".");
      fail(`${path}: ${issue.message}`);
    }
    const parsedDecision = parsed.data;
    if (parsedDecision === undefined) return fail(`decisions.${index}: invalid decision`);
    decisions.push(parsedDecision);
  });
  const seen = new Set<string>();
  for (const decision of decisions) {
    const label = `decision ${decision.id}`;
    if (seen.has(decision.id)) fail(`${label} is declared twice`);
    seen.add(decision.id);
    if (!agentIds.includes(decision.agent)) fail(`${label} names unknown agent ${decision.agent}`);
    if (isMindDecision(decision)) continue;
    if (!decision.choices.some((choice) => choice.weight > 0)) fail(`${label} needs a choice with a positive weight`);
    const sets = decision.choices.some((choice) => choice.action.type === "set");
    if (sets && !identifierPattern.test(decision.agent)) {
      fail(`${label} sets a variable, but agent ${decision.agent} is not a valid Simfile fed_by actor id`);
    }
  }
  return { version: 1, decisions };
};

/**
 * Chooses one action. A decision with a single positive weight is a script
 * and never draws. Several positive weights draw once from the seed and id.
 */
export const chooseAction = (decision: BrowserScriptedDecision, seed: string): BrowserAgentAction => {
  const weights = decision.choices.map((choice) => choice.weight);
  const positive = weights.filter((weight) => weight > 0).length;
  const index = positive === 1
    ? weights.findIndex((weight) => weight > 0)
    : pickWeightedIndex(weights, decisionDraw(seed, decision.id));
  return decision.choices[index].action;
};
