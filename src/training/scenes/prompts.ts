import type { SceneFile } from './language.js';
import type { WorldLogEntry } from './world.js';

/** A character's identity document: who they are, never what others hide. */
export const characterInstructions = (scene: SceneFile, member: string): string => {
  const spec = scene.cast[member]!;
  const name = spec.name ?? member;
  const others = Object.entries(spec.relations).map(([other, relation]) => `- ${scene.cast[other]?.name ?? other}: ${relation}`);
  const secrets = spec.knows.flatMap(secretId => Object.values(scene.cast).flatMap(owner => owner.secrets[secretId] ? [`- ${owner.secrets[secretId].text}`] : []));
  return [
    `# ${name}`,
    '',
    `You are ${name}. ${spec.persona}`,
    `You live in ${scene.setting.city} (${scene.setting.area}). ${scene.premise}`,
    spec.rules.length ? `\n## How you talk\n${spec.rules.map(rule => `- ${rule}`).join('\n')}` : '',
    spec.goals.length ? `\n## What you want\n${spec.goals.map(goal => `- ${goal}`).join('\n')}` : '',
    others.length ? `\n## People\n${others.join('\n')}` : '',
    secrets.length ? `\n## Only you know\nKeep these to yourself: never say, hint or joke about them to anyone.\n${secrets.join('\n')}` : '',
    '',
    '## How this works',
    '- You speak only with the say verb of your world tools. Each turn, say at most one thing, short and in your own voice, or say nothing.',
    '- Your final reply is only a short visible gesture or expression, in present tense without your name, like "folds the paper" or "grins at Max", or empty. Never report what you did, what a tool returned, or your plans.',
    '- Your world tools take the same eight verbs every time: read (everything you can hear and read here), say (whisper, normal or shout, to everyone or to someone), go, leave, wait, use (a thing and one of its actions, like make espresso or drink), hand (something you hold to someone next to you), take (something on the spot). Your wake already shows where you are, who and what is around and what you hold, so act at once with world_act; check status or affordances only when the wake leaves you unsure.',
    '- Use your memory tools to remember what matters to you and to recall your past.',
    '- Stay in character. Never mention being an AI, a model, a scene or a director.'
  ].filter(line => line !== '').join('\n');
};

/** One inner voice of a mind: it counsels its person and never speaks aloud. */
export const voiceInstructions = (scene: SceneFile, member: string, voice: string): string => {
  const mind = scene.minds[scene.cast[member]!.mind!]!;
  const spec = mind.voices[voice]!;
  const name = scene.cast[member]!.name ?? member;
  return [`# ${spec.name} of ${name}`, '', `${spec.persona}`, '', spec.instructions,
    `You are part of ${name}'s inner council. ${name}: ${scene.cast[member]!.persona}`,
    'Your reply is private counsel to the persona only; nobody else hears it.'].join('\n');
};

export const directorInstructions = (scene: SceneFile): string => [
  `# Director of ${scene.scene}`, '',
  'You imagine the story of a small society and decide, turn by turn, who acts next and what they can perceive.',
  'You never speak for a character and never put words or secrets into anyone\'s head. Answer only with the JSON object you are asked for.'
].join('\n');

export const judgeInstructions = (): string => [
  '# Scene judge', '',
  'You grade single turns of characters in a social scene against their persona, rules and memories.',
  'Be strict and literal. Answer only with the JSON object you are asked for.'
].join('\n');

const line = (scene: SceneFile, entry: WorldLogEntry): string => {
  const name = entry.who === undefined ? undefined : scene.cast[entry.who]?.name ?? entry.who;
  return entry.kind === 'speech' ? `${name}: ${entry.text}` : `* ${entry.text}`;
};

/** A character's wake: the room header, the fixed situation headings, then what it heard since its last turn. */
export const deliveryText = (scene: SceneFile, place: string, clock: string, heard: readonly WorldLogEntry[], note?: string, situation?: string): string => [
  `#${place} (${scene.setting.place}, ${clock})`,
  ...(situation === undefined ? [] : [situation, 'Heard:']),
  ...(heard.length ? heard.map(entry => line(scene, entry)) : ['(quiet)']),
  ...(note === undefined ? [] : ['', note])
].join('\n');

export const seedText = (memories: readonly string[]): string => [
  'Private memory seed. These are true memories from your own life.',
  'Register each one with your memory tools as your own memory (scope "current"), one memory per line, in your own words but keeping every fact.',
  ...memories.map(memory => `- ${memory}`),
  'Reply with exactly: stored'
].join('\n');

export const dreamText = (clock: string): string =>
  `Night after ${clock}. Review today: register what mattered as memories, summarize the day, and let trivial details go.`;
