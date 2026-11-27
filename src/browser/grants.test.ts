import { describe, expect, it } from "vitest";

import { preserveDeclaration, resolveRuntimeGrant, resolveToolGrants } from "./grants.js";
import { agentManifest } from "./pilot.test-helper.js";
import { resolveOrganizationGraph } from "./resolveOrganization.js";

const graphOf = (files: Record<string, string>) => resolveOrganizationGraph(new Map(Object.entries(files)));

const team = (name: string, ref: string, tools: string, moreMembers = ""): string => `
spawnfile_version: "0.1"
kind: team
name: ${name}
mode: swarm
members:
  - id: kit
    ref: ${ref}
${moreMembers}shared:
  environment:
    mcp_servers:
      - name: workbench
        transport: stdio
        command: node
        env: { WORKBENCH_TOKEN: do-not-leak }
        tools: ${tools}
      - name: checker
        transport: streamable_http
        url: https://checker.example/mcp
        auth: { secret: CHECKER_KEY }
        opt_in: true
`;

describe("browser grants", () => {
  it("resolves inherited, narrowed and local tool grants without credentials", () => {
    const graph = graphOf({
      Spawnfile: team("root", "./agents/kit", "[read_item, file_item]"),
      "agents/kit/Spawnfile": agentManifest("kit", `
environment:
  mcp_servers:
    - name: workbench
      tools: [read_item]
    - name: local
      transport: sse
      url: https://local.example/sse
`)
    });
    const grants = resolveToolGrants(graph, graph.agents.get("kit")!);
    expect(grants).toEqual([
      { server: "local", tools: "all", transport: "sse" },
      { server: "workbench", tools: ["read_item"], transport: "stdio" }
    ]);
    expect(JSON.stringify(grants)).not.toMatch(/do-not-leak|CHECKER_KEY|example/);
  });

  it("refuses an override with nothing to inherit and conflicting grants across teams", () => {
    const orphan = graphOf({
      Spawnfile: 'spawnfile_version: "0.1"\nkind: team\nname: root\nmode: swarm\nmembers:\n  - id: kit\n    ref: ./agents/kit\n',
      "agents/kit/Spawnfile": agentManifest("kit", "\nenvironment:\n  mcp_servers:\n    - name: workbench\n")
    });
    expect(() => resolveToolGrants(orphan, orphan.agents.get("kit")!)).toThrow(/overrides MCP server workbench/);

    const files = (subTools: string): Record<string, string> => ({
      Spawnfile: team("root", "./agents/kit", "[read_item]", "  - id: sub\n    ref: ./teams/sub\n"),
      "teams/sub/Spawnfile": team("sub", "../../agents/kit", subTools),
      "agents/kit/Spawnfile": agentManifest("kit")
    });
    const same = graphOf(files("[read_item]"));
    expect(resolveToolGrants(same, same.agents.get("kit")!).map((grant) => grant.server)).toEqual(["workbench"]);
    const conflict = graphOf(files("[file_item]"));
    expect(() => resolveToolGrants(conflict, conflict.agents.get("kit")!)).toThrow(/conflicting MCP server workbench/);
  });

  it("preserves model and harness declarations and masks credential-shaped values", () => {
    const graph = graphOf({
      Spawnfile: 'spawnfile_version: "0.1"\nkind: team\nname: root\nmode: swarm\nmembers:\n  - id: kit\n    ref: ./agents/kit\n  - id: mara\n    ref: ./agents/mara\n',
      "agents/kit/Spawnfile": `
spawnfile_version: "0.1"
kind: agent
name: kit
runtime:
  name: scripted-voice
  options:
    lines: ["hello", "Bearer abcdefghijklmnop"]
    api_key: sk-live-value
    nested: { session_token: abc, depth: 2 }
execution:
  model:
    auth: { method: codex }
    primary: { provider: openai, name: gpt-5 }
`,
      "agents/mara/Spawnfile": agentManifest("mara")
    });
    expect(resolveRuntimeGrant(graph.agents.get("kit")!)).toEqual({
      execution: { model: { auth: { method: "codex" }, primary: { name: "gpt-5", provider: "openai" } } },
      runtime: {
        name: "scripted-voice",
        options: { api_key: "[REDACTED]", lines: ["hello", "Bearer [REDACTED]"], nested: { depth: 2, session_token: "[REDACTED]" } }
      }
    });
    expect(resolveRuntimeGrant(graph.agents.get("mara")!)).toEqual({ runtime: { name: "openclaw" } });
    expect(preserveDeclaration(null)).toBeNull();
  });
});
