import type { SceneFile } from './language.js';
import type { SceneAgent, SceneAgentPort, SceneAgentSpec, SceneWake, SceneTurnResult } from './ports.js';
import { characterInstructions, directorInstructions, judgeInstructions, voiceInstructions } from './prompts.js';

export const DIRECTOR_ID = 'director';
export const JUDGE_ID = 'judge';
export const voiceId = (member: string, voice: string): string => `${member}-${voice}`;

/** Every agent a scene needs: characters, their inner voices, the director and the judge. */
export const castSpecs = (scene: SceneFile, world: (member: string) => { url: string; token: string }): SceneAgentSpec[] => {
  const specs: SceneAgentSpec[] = [];
  for (const [member, spec] of Object.entries(scene.cast)) {
    specs.push({ id: member, name: spec.name ?? member, instructions: characterInstructions(scene, member), model: spec.model, role: 'character', world: world(member) });
    const mind = spec.mind === undefined ? undefined : scene.minds[spec.mind];
    for (const [voice, voiceSpec] of Object.entries(mind?.voices ?? {})) {
      specs.push({ id: voiceId(member, voice), name: `${voiceSpec.name} of ${spec.name ?? member}`, instructions: voiceInstructions(scene, member, voice), model: voiceSpec.model ?? spec.model, role: 'voice' });
    }
  }
  specs.push({ id: DIRECTOR_ID, name: 'Director', instructions: directorInstructions(scene), model: scene.director.model, role: 'director' });
  specs.push({ id: JUDGE_ID, name: 'Judge', instructions: judgeInstructions(), model: scene.judge.model, role: 'judge' });
  return specs;
};

/** Started agents by id; a missing agent is a programming error. */
export class SceneCast {
  private constructor(private readonly agents: Map<string, SceneAgent>, readonly specs: readonly SceneAgentSpec[]) {}

  static async start(port: SceneAgentPort, specs: readonly SceneAgentSpec[], only?: ReadonlySet<string>): Promise<SceneCast> {
    const agents = new Map<string, SceneAgent>();
    try {
      for (const spec of specs) if (only === undefined || only.has(spec.id)) agents.set(spec.id, await port.start(spec));
    } catch (error) {
      await Promise.allSettled([...agents.values()].map(agent => agent.stop()));
      throw error;
    }
    return new SceneCast(agents, specs);
  }

  wake(id: string, event: SceneWake): Promise<SceneTurnResult> {
    const agent = this.agents.get(id);
    if (agent === undefined) throw new Error(`scene agent ${id} was not started`);
    return agent.wake(event);
  }

  spec(id: string): SceneAgentSpec | undefined { return this.specs.find(spec => spec.id === id); }

  /** Opens a new conversation for the given agents, or for all of them. */
  async fresh(ids?: readonly string[]): Promise<void> {
    await Promise.all([...this.agents].filter(([id]) => ids === undefined || ids.includes(id)).map(([, agent]) => agent.fresh?.()));
  }

  async stop(): Promise<void> { await Promise.allSettled([...this.agents.values()].map(agent => agent.stop())); }
}
