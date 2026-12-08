import { z } from 'zod';
import { compatibleWireLiteral } from '../../../shared/trainingLegacy/index.js';
import { identifier, probability, provider } from './common.js';
import { rowRegexSafetyIssue } from './row-regex.js';

/** Every grader-format zod schema and the types inferred from it; behavior stays in the sibling modules. */
/** The empty alternative exposes the engine's capture count without parsing regex syntax. */
const rowRegex = z.string().max(200).superRefine((source, context) => {
  if (source.length > 200) return;
  try {
    new RegExp(source, 'm');
    const issue = rowRegexSafetyIssue(source);
    if (issue) {
      context.addIssue({ code: 'custom', message: issue });
      return;
    }
    if (new RegExp(`(?:${source})|`, 'm').exec('')!.length !== 2) {
      context.addIssue({ code: 'custom', message: 'requires exactly one capture group for the row id' });
    }
  } catch {
    context.addIssue({ code: 'custom', message: 'invalid row regex' });
  }
});
export const rowsSchema = z.strictObject({
  heading: rowRegex, cite: rowRegex,
  leading_citations: z.enum(['keep', 'previous']).default('keep'),
});


const predicate = z.union([
  z.strictObject({ field: z.string().min(1), equals: z.json() }),
  z.strictObject({ field: z.string().min(1), in: z.array(z.json()).min(1) }),
]);
const fields = {
  id: identifier,
  level: z.enum(['article', 'paragraph', 'sentence']).default('article'),
  ask: z.string().min(1).optional(),
  type: z.enum(['yes-no', 'choice', 'score']),
  expected: z.union([z.string(), z.number(), z.array(z.string()), z.array(z.number())]),
  options: z.array(identifier).min(2).max(16).optional(),
  scale: z.tuple([z.number().int(), z.number().int()]).optional(),
  reads: z.array(z.string().min(1)),
  when: z.union([z.string().min(1), predicate]).optional(),
  not_applicable: probability.default(1),
};
export const questionSchema = z.strictObject({ ...fields, weight: z.number().nonnegative().default(1) });
export const gateQuestionSchema = z.strictObject(fields);
export type Question = z.infer<typeof questionSchema>;
export type GateQuestion = z.infer<typeof gateQuestionSchema>;

const labelerSchema = z.union([
  z.strictObject({ kind: z.literal('model'), provider, model: z.string().min(1) }),
  z.strictObject({ kind: z.literal('signal'), name: z.string().min(1), source: z.string().min(1) }),
  z.strictObject({ kind: z.literal('human'), name: z.string().min(1) }),
  z.strictObject({ kind: z.literal('editor'), name: z.string().min(1), source: z.string().min(1).optional() }),
]);
export const labelsSchema = z.strictObject({
  schema: compatibleWireLiteral('spawnfile.training.labels.v1'), grader: identifier,
  labelers: z.record(identifier, labelerSchema),
  labels: z.array(z.strictObject({
    id: identifier, lineage: identifier,
    example: z.strictObject({ dataset: identifier, id: identifier }).optional(),
    output: z.json(), context: z.record(identifier, z.json()),
    asked: z.array(identifier).optional(),
    askedByInstance: z.record(identifier, z.array(identifier)).optional(),
    votes: z.record(identifier, z.record(identifier, z.union([z.string(), z.number().int()]))),
    provenance: z.record(identifier, z.record(z.string(), z.json())),
  })),
});
export type Labels = z.infer<typeof labelsSchema>;
export type Label = Labels['labels'][number];
export type Labeler = Labels['labelers'][string];

const between = z.tuple([probability, probability]).refine(([lo, hi]) => lo < hi, 'requires lo < hi');
const escalation = z.union([
  z.strictObject({ to: identifier, between, max_calls_per_trial: z.number().int().positive().optional() }),
  z.strictObject({ to: identifier, target_accuracy: z.number().gt(0.5).max(1), max_calls_per_trial: z.number().int().positive().optional() }),
]);
const localModel = z.strictObject({ backend: z.literal('jev-http'), endpoint: z.url(), name: z.string().min(1) });
const ollamaModel = localModel.extend({ backend: z.literal('ollama-logprobs'),
  context_tokens: z.number().int().min(2048).max(131072).default(16384) });
const teacherModel = z.strictObject({ backend: z.literal('teacher'), teacher: identifier });
const typeSafeModel = z.strictObject({ backend: z.literal('typesafe'), name: z.string().regex(/^jev-\d+\.\d+\.\d+$/),
  endpoint: z.url({ protocol: /^https$/ }).default('https://api.typesafe.ai/v1/systemone'),
  price_per_mtok_usd: z.number().finite().positive().optional(), concurrency: z.number().int().min(1).max(32).default(8) });
const modelSchema = z.union([localModel, ollamaModel, teacherModel, typeSafeModel]);
const namedModelSchema = z.union([localModel.extend({ id: identifier }), ollamaModel.extend({ id: identifier }), teacherModel.extend({ id: identifier }), typeSafeModel.extend({ id: identifier })]);
export type DecisionModel = z.infer<typeof modelSchema>;
export type NamedDecisionModel = z.infer<typeof namedModelSchema>;
export const graderSchema = z.strictObject({
  schema: compatibleWireLiteral('spawnfile.training.grader.v1'), id: identifier,
  golden: z.union([z.string().min(1), labelsSchema.extend({ grader: identifier.optional() })]), calibration: z.string().min(1),
  context: z.record(identifier, z.strictObject({ description: z.string(), rows: rowsSchema.optional() })).default({}),
  teachers: z.array(z.strictObject({ id: identifier, provider, model: z.string().min(1), effort: z.string().min(1).optional() })),
  model: modelSchema.optional(),
  max_spend_usd: z.number().finite().nonnegative().optional(),
  models: z.array(namedModelSchema).min(1).max(4).optional(),
  escalate: escalation,
  uncalibrated: z.enum(['refuse', 'teacher']).default('refuse'),
  gates: z.array(z.union([z.strictObject({ id: identifier, check: z.record(z.string(), z.unknown()) }), gateQuestionSchema])).default([]),
  questions: z.array(questionSchema).min(1),
  score: z.strictObject({ method: z.enum(['weighted', 'fitted-weights']), pass_at: probability.default(0) }),
}).refine(value => (value.model === undefined) !== (value.models === undefined), {
  path: ['models'], message: 'exactly one of model or models is required',
});
export type Grader = z.infer<typeof graderSchema>;
export type Gate = Grader['gates'][number];
