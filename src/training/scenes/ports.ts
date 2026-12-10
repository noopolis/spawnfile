/** What a scene asks one agent runtime to be: one agent, one model, optionally world-bound. */
export interface SceneAgentSpec {
  readonly id: string;
  readonly name: string;
  readonly instructions: string;
  readonly model: string;
  readonly role: 'character' | 'voice' | 'director' | 'judge';
  /** Present when the agent's world tools reach the scene world. */
  readonly world?: { readonly url: string; readonly token: string };
}

/** The wake an agent runtime receives; the same fields a delivered wake carries in production. */
export interface SceneWake {
  readonly id: string;
  readonly kind: 'message' | 'schedule' | 'manual' | 'dream';
  readonly from?: string;
  readonly text: string;
  readonly transportText?: string;
  readonly delivery?: { readonly eventId: string; readonly sender: string; readonly target: string; readonly contextId: string };
  readonly context?: { readonly roomId?: string };
}

export interface SceneTokens { readonly input: number; readonly output: number; readonly cached: number }

export interface SceneTurnResult {
  readonly ok: boolean;
  readonly text: string;
  readonly error?: string;
  /** The runtime's own turn id, joining this result to its trace files. */
  readonly turnId?: string;
  /** Trace schemas the runtime wrote for this turn, as found on disk. */
  readonly formats?: readonly string[];
  readonly tokens: SceneTokens;
  readonly durationMs: number;
}

export interface SceneAgent {
  wake(event: SceneWake): Promise<SceneTurnResult>;
  /** Starts the next wake on a new conversation; durable memory stays. Each scene opens fresh so context never grows all day. */
  fresh?(): Promise<void>;
  stop(): Promise<void>;
}

/** Supplied by runtime composition; the scene core never names or imports a runtime. */
export interface SceneAgentPort {
  start(spec: SceneAgentSpec): Promise<SceneAgent>;
  /** The agent's own remembered texts, read from its memory ledger, for the memory check. */
  memories?(agentId: string): Promise<readonly string[]>;
}

export const NO_TOKENS: SceneTokens = Object.freeze({ input: 0, output: 0, cached: 0 });
export const addTokens = (left: SceneTokens, right: SceneTokens): SceneTokens =>
  ({ input: left.input + right.input, output: left.output + right.output, cached: left.cached + right.cached });
export const tokenTotal = (tokens: SceneTokens): number => tokens.input + tokens.output + tokens.cached;
