import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';

import type { SceneAgent, SceneAgentPort, SceneAgentSpec, SceneTokens, SceneTurnResult, SceneWake } from '../../../../training/index.js';

/** Short teacher names a scene file may use, resolved to the subscription proxy's model ids. */
export const SCENE_MODEL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-2',
  haiku: 'claude-haiku-5-5',
});

export interface NativeSceneAgentsOptions {
  /** Command and leading arguments that start `daimon-runtime`, e.g. `node dist/runtime/cli.js`. */
  readonly command: readonly string[];
  readonly root: string;
  readonly runId: string;
  readonly endpoint: { readonly baseUrl: string; readonly compatibility: 'openai' | 'anthropic' };
  /** Name of the environment variable holding the endpoint key; the value is never written to disk. */
  readonly keyEnv: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly rawCaptureMaxTurns?: number;
  readonly wakeTimeoutMs?: number;
}

const WORLD_TOKEN_ENV = 'SCENE_WORLD_TOKEN';

const readJson = async (file: string): Promise<Record<string, unknown> | undefined> => {
  try { return JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>; } catch { return undefined; }
};

/** Usage and provider failure of one raw-captured turn, summed over its assistant messages. */
export const capturedTurn = (events: string): { tokens: SceneTokens; error?: string } => {
  let input = 0; let output = 0; let cached = 0; let error: string | undefined;
  for (const line of events.split('\n')) {
    if (line.trim() === '') continue;
    let parsed: { event?: { type?: string; message?: { role?: string; usage?: Record<string, number>; stopReason?: string; errorMessage?: string } } };
    try { parsed = JSON.parse(line) as typeof parsed; } catch { continue; }
    const message = parsed.event?.type === 'message_end' ? parsed.event.message : undefined;
    if (message?.role !== 'assistant') continue;
    input += message.usage?.input ?? 0;
    output += message.usage?.output ?? 0;
    cached += (message.usage?.cacheRead ?? 0) + (message.usage?.cacheWrite ?? 0);
    if (message.stopReason === 'error') error = message.errorMessage ?? 'provider error';
    else error = undefined;
  }
  return { tokens: { input, output, cached }, ...(error === undefined ? {} : { error }) };
};

/** Finds the trace files Daimon wrote for one wake and reads their schema ids, usage and failure. */
export const readTurnArtifacts = async (runtimeHome: string, wakeId: string): Promise<{ turnId?: string; formats: string[]; tokens: SceneTokens; error?: string }> => {
  const formats: string[] = [];
  const trace = await readJson(path.join(runtimeHome, 'telemetry', 'turns', `${wakeId}.json`));
  const turnId = typeof trace?.turn_id === 'string' ? trace.turn_id : undefined;
  if (typeof trace?.schema === 'string') formats.push(trace.schema);
  const rawRoot = path.join(runtimeHome, 'private-training', 'pi', 'raw', 'turns');
  const rawDir = (await readdir(rawRoot).catch(() => [] as string[])).filter(name => name.endsWith(`-${wakeId}`)).sort().at(-1);
  let captured: ReturnType<typeof capturedTurn> = { tokens: { input: 0, output: 0, cached: 0 } };
  if (rawDir !== undefined) {
    const manifest = await readJson(path.join(rawRoot, rawDir, 'manifest.json'));
    if (typeof manifest?.schema === 'string') formats.push(manifest.schema);
    captured = capturedTurn(await readFile(path.join(rawRoot, rawDir, 'events.ndjson'), 'utf8').catch(() => ''));
  }
  if (turnId !== undefined) {
    const trajectory = await readJson(path.join(runtimeHome, 'telemetry', 'world-trajectories', `${turnId}.json`));
    if (typeof trajectory?.schema === 'string') formats.push(trajectory.schema);
  }
  return { ...(turnId === undefined ? {} : { turnId }), formats, ...captured };
};

/** The texts an agent chose to remember, read from its memory ledger as data. */
export const ledgerMemories = (ledger: string): string[] => ledger.split('\n').flatMap(line => {
  if (line.trim() === '') return [];
  try {
    const event = JSON.parse(line) as { type?: string; tags?: string[]; content?: { text?: string } };
    if (event.tags?.includes('turn-audit') || typeof event.content?.text !== 'string' || !String(event.type).startsWith('memory.')) return [];
    return [event.content.text];
  } catch { return []; }
});

type HostResponse = { ok: boolean; text?: string; error?: string; durationMs?: number };

/** One running `daimon-runtime native-agent` process and its line protocol. */
class HostProcess {
  private readonly pending = new Map<string, (response: HostResponse) => void>();
  private sequence = 0;
  private exited: string | undefined;

  constructor(private readonly child: ChildProcessWithoutNullStreams, private readonly timeoutMs: number) {
    createInterface({ input: child.stdout }).on('line', line => {
      let response: { id?: string; ok?: boolean; text?: string; error?: string; durationMs?: number };
      try { response = JSON.parse(line) as typeof response; } catch { return; }
      if (response.id !== undefined) this.pending.get(response.id)?.({ ...response, ok: response.ok === true });
    });
    child.on('exit', code => {
      this.exited = `native agent exited with ${code}`;
      for (const resolve of this.pending.values()) resolve({ ok: false, error: this.exited });
      this.pending.clear();
    });
  }

  request(body: Record<string, unknown>): Promise<HostResponse> {
    if (this.exited !== undefined) return Promise.resolve({ ok: false, error: this.exited });
    const id = String(++this.sequence);
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ ok: false, error: 'wake timed out' }); }, this.timeoutMs);
      this.pending.set(id, response => { clearTimeout(timer); this.pending.delete(id); resolve(response); });
      this.child.stdin.write(`${JSON.stringify({ id, ...body })}\n`);
    });
  }

  async stop(): Promise<void> {
    if (this.exited === undefined) await this.request({ op: 'stop' });
    this.exited ??= 'native agent exited after stop';
    this.child.stdin.end();
  }
}

interface HostLaunch { readonly configPath: string; readonly env: NodeJS.ProcessEnv }

/**
 * One scene agent. A world-bound agent runs two configurations of the same
 * runtime home, one at a time: with world tools for its scene turns, and
 * without them for seeds and dreams, because Daimon replaces the text of a
 * world-capable wake that carries no world nudge with its own world prompt.
 */
class NativeSceneAgent implements SceneAgent {
  private host: HostProcess | undefined;
  private mode: 'world' | 'offworld' | undefined;

  constructor(private readonly id: string, private readonly launches: { world?: HostLaunch; offworld: HostLaunch },
    private readonly command: readonly string[], readonly runtimeHome: string, private readonly timeoutMs: number) {}

  async open(mode: 'world' | 'offworld'): Promise<void> {
    if (this.mode === mode) return;
    await this.host?.stop();
    this.host = undefined;
    const launch = mode === 'world' ? this.launches.world! : this.launches.offworld;
    const [command, ...prefix] = this.command;
    const child = spawn(command!, [...prefix, 'native-agent', '--config', launch.configPath], { env: launch.env, stdio: ['pipe', 'pipe', 'pipe'] });
    const stderr: string[] = [];
    child.stderr.on('data', (chunk: Buffer) => { stderr.push(chunk.toString('utf8')); if (stderr.length > 50) stderr.shift(); });
    await new Promise<void>((resolve, reject) => {
      const lines = createInterface({ input: child.stdout });
      const onExit = (code: number | null): void => reject(new Error(`native agent ${this.id} exited with ${code}: ${stderr.join('').slice(-400)}`));
      child.once('exit', onExit);
      lines.once('line', line => {
        lines.close();
        child.off('exit', onExit);
        if (line.includes('"op":"ready"')) resolve();
        else reject(new Error(`native agent ${this.id} did not start: ${line.slice(0, 200)}`));
      });
    });
    this.host = new HostProcess(child, this.timeoutMs);
    this.mode = mode;
  }

  async wake(event: SceneWake): Promise<SceneTurnResult> {
    await this.open(this.launches.world !== undefined && event.transportText !== undefined ? 'world' : 'offworld');
    const response = await this.host!.request({ op: 'wake', event });
    const artifacts = await readTurnArtifacts(this.runtimeHome, event.id);
    const error = response.ok ? artifacts.error : response.error ?? 'wake failed';
    return {
      ok: error === undefined, text: error === undefined ? response.text ?? '' : '', ...(error === undefined ? {} : { error }),
      ...(artifacts.turnId === undefined ? {} : { turnId: artifacts.turnId }), formats: artifacts.formats,
      tokens: artifacts.tokens, durationMs: response.durationMs ?? 0,
    };
  }

  /** A new host process opens a new Pi session; the runtime home and its memory stay. */
  async fresh(): Promise<void> {
    await this.host?.stop();
    this.host = undefined;
    this.mode = undefined;
  }

  async stop(): Promise<void> { await this.host?.stop(); }
}

/** Starts one Daimon native host process per scene agent, each with its own runtime home. */
export class NativeSceneAgents implements SceneAgentPort {
  constructor(private readonly options: NativeSceneAgentsOptions) {}

  home(agentId: string): string { return path.join(this.options.root, agentId, 'runtime'); }

  async start(spec: SceneAgentSpec): Promise<SceneAgent> {
    const base = path.join(this.options.root, spec.id);
    await mkdir(path.join(base, 'workspace'), { recursive: true });
    const config = {
      version: 'daimon.native-agent-host.v1',
      agent: { id: spec.id, name: spec.name, instructions: spec.instructions },
      workspacePath: path.join(base, 'workspace'),
      runtimeHomePath: this.home(spec.id),
      model: { provider: 'subproxy', name: SCENE_MODEL_ALIASES[spec.model] ?? spec.model, endpoint: this.options.endpoint, auth: { method: 'api_key', keyEnv: this.options.keyEnv } },
      memory: { tokenBudget: 1800 },
      rawTrainingCapture: { maxTurns: this.options.rawCaptureMaxTurns ?? 100_000 },
    };
    const env = { ...(this.options.environment ?? process.env), NOOPOLIS_RUN_ID: this.options.runId };
    const write = async (name: string, body: unknown): Promise<string> => {
      const file = path.join(base, name);
      await writeFile(file, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
      return file;
    };
    const offworld = { configPath: await write('native-agent.json', config), env };
    const world = spec.world === undefined ? undefined : {
      configPath: await write('native-agent-world.json', { ...config, world: { url: spec.world.url, tokenEnv: WORLD_TOKEN_ENV }, worldTools: 'verbs' }),
      env: { ...env, [WORLD_TOKEN_ENV]: spec.world.token }
    };
    const agent = new NativeSceneAgent(spec.id, { ...(world === undefined ? {} : { world }), offworld }, this.options.command, this.home(spec.id), this.options.wakeTimeoutMs ?? 300_000);
    await agent.open(world === undefined ? 'offworld' : 'world');
    return agent;
  }

  async memories(agentId: string): Promise<readonly string[]> {
    return ledgerMemories(await readFile(path.join(this.home(agentId), 'memory', 'events.jsonl'), 'utf8').catch(() => ''));
  }
}
