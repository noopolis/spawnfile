/** Supported limits of the browser organization. Inputs beyond them are refused, never truncated. */
export const BROWSER_ORGANIZATION_LIMITS = Object.freeze({
  /** A browser society can share one roster across several native compile units. */
  maxAgents: 512,
  /** Mirrors the native organization member depth ceiling. */
  maxTeamDepth: 8,
  maxFiles: 4096,
  maxDecisions: 10_000,
  maxChoicesPerDecision: 32,
  maxDecisionIdLength: 96,
  maxMessageIdLength: 128,
  maxMessageTextLength: 4000,
  maxMessagesPerLoop: 10_000,
  /** Simfile caps `act_id` at 128 characters. */
  maxActIdLength: 128
});

export type BrowserOrganizationLimits = typeof BROWSER_ORGANIZATION_LIMITS;

export const ROOT_MANIFEST_PATH = "Spawnfile";
export const POLICY_FILE_PATH = "browser-agents.json";

/** Simfile identifier form, used by variable ids and `fed_by` actors. */
export const SIMFILE_IDENTIFIER_PATTERN_SOURCE = "^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$";
