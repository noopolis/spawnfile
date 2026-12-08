import { resolveInheritedMcpServers } from "../compiler/mcpServerInheritance.js";
import type { McpServer } from "../manifest/schemas.js";
import { SpawnfileError } from "../shared/errors.js";
import { redactSensitiveText } from "../shared/redaction.js";

import { compareText } from "./paths.js";
import type { GraphAgent, GraphTeam, OrganizationGraph } from "./resolveOrganization.js";
import type { BrowserAgent, BrowserToolGrant } from "./types.js";

const SENSITIVE_KEY_PATTERN = /api[_-]?key|token|secret|password|passwd|credential|authorization|cookie/iu;
const REDACTED = "[REDACTED]";

/**
 * Deep-copies a declaration for inspection. String values under
 * credential-shaped keys are masked, and token-shaped text is masked anywhere.
 */
export const preserveDeclaration = (value: unknown, key = ""): unknown => {
  if (typeof value === "string") {
    return SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : redactSensitiveText(value);
  }
  if (Array.isArray(value)) return value.map((entry) => preserveDeclaration(entry, key));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entry]) =>
      [entryKey, preserveDeclaration(entry, entryKey)]));
  }
  return value;
};

const stableJson = (value: unknown): string => JSON.stringify(value, (_key, entry: unknown) =>
  typeof entry === "object" && entry !== null && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([left], [right]) => compareText(left, right)))
    : entry);

/**
 * Effective MCP servers for one agent: each direct team's shared servers are
 * inherited with the native rules, then merged across teams. The same server
 * name must resolve identically in every team, as the compiler requires.
 */
export const resolveToolGrants = (graph: OrganizationGraph, agent: GraphAgent): BrowserToolGrant[] => {
  const servers = new Map<string, McpServer>();
  for (const membership of agent.memberships) {
    const team = graph.teams.get(membership.teamSource) as GraphTeam;
    const effective = resolveInheritedMcpServers(
      agent.manifest.name,
      team.manifest.shared?.environment?.mcp_servers,
      agent.manifest.environment?.mcp_servers
    );
    for (const server of effective) {
      const previous = servers.get(server.name);
      if (previous && stableJson(previous) !== stableJson(server)) {
        throw new SpawnfileError(
          "validation_error",
          `Agent ${agent.manifest.name} receives conflicting MCP server ${server.name} across team imports`
        );
      }
      servers.set(server.name, server);
    }
  }
  // Only the grant is exposed: command, url, env and auth never leave this module.
  return [...servers.values()]
    .sort((left, right) => compareText(left.name, right.name))
    .map((server) => ({ server: server.name, tools: server.tools ? [...server.tools] : "all", transport: server.transport }));
};

export const resolveRuntimeGrant = (agent: GraphAgent): Pick<BrowserAgent, "execution" | "runtime"> => {
  const binding = agent.manifest.runtime as NonNullable<GraphAgent["manifest"]["runtime"]>;
  const runtime = typeof binding === "string"
    ? { name: binding }
    : {
        name: binding.name,
        ...(binding.options ? { options: preserveDeclaration(binding.options) as Record<string, unknown> } : {})
      };
  return {
    ...(agent.manifest.execution
      ? { execution: preserveDeclaration(agent.manifest.execution) as Record<string, unknown> }
      : {}),
    runtime
  };
};
