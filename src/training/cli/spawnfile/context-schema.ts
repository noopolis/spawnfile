import { z } from 'zod';

/** The canonical training-context receipt Spawnfile hands to the training CLI. */
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const text = z.string().min(1);
const source = z.object({ sourcePath: text, destinationPath: text, sha256: digest }).strict();
export const spawnfileTrainingContextSchema = z.object({ version: z.literal('spawnfile.training-context.v1'),
  producer: z.object({ package: z.literal('spawnfile'), version: text }).strict(),
  project: z.object({ root: text, manifest: text, sourceDigest: digest }).strict(),
  agent: z.object({ id: text, name: text, source: text, runtime: text, engine: text.nullable(),
    model: z.object({ provider: text, name: text, authMethod: text }).strict().nullable() }).strict(),
  sources: z.array(source).min(1).max(10000),
  documents: z.array(source.extend({ role: text }).strict()).max(128),
  skills: z.array(source.extend({ name: text, ref: text, requiresMcp: z.array(text) }).strict()).max(1000),
  resources: z.array(z.object({ id: text, kind: z.enum(['bundle', 'git', 'volume']), mount: text,
    mode: z.enum(['mutable', 'readonly']), sharing: z.enum(['per_agent', 'team']),
    definitionDigest: digest, pin: text.nullable() }).strict()).max(1000),
  requirements: z.object({ nativeCompilation: z.literal(true), isolatedPreparation: z.literal(true) }).strict(),
}).strict();
export type SpawnfileTrainingContext = z.infer<typeof spawnfileTrainingContextSchema>;
