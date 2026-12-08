import { describe, expect, it } from "vitest";

import { BROWSER_ORGANIZATION_LIMITS } from "./limits.js";
import { agentManifest, pilotFiles } from "./pilot.test-helper.js";
import { resolveOrganizationGraph, resolveRepresentatives } from "./resolveOrganization.js";

const graphOf = (files: Record<string, string>) => resolveOrganizationGraph(new Map(Object.entries(files)));

const team = (name: string, members: string, extra = "mode: swarm"): string =>
  `spawnfile_version: "0.1"\nkind: team\nname: ${name}\n${extra}\nmembers:\n${members}\n`;

describe("resolveOrganizationGraph", () => {
  it("resolves nested teams and gives a shared agent one identity", () => {
    const graph = graphOf(pilotFiles());
    expect([...graph.agents.keys()]).toEqual(["ivy", "kit", "mara"]);
    expect([...graph.teams.keys()].sort()).toEqual(["", "teams/desk", "teams/desk/teams/press"]);
    const kit = graph.agents.get("kit");
    expect(kit?.source).toBe("agents/kit");
    expect(kit?.memberships.map((membership) => membership.teamName)).toEqual(["desk", "press"]);
  });

  it("resolves representatives through lead, external and swarm fallback", () => {
    const graph = graphOf(pilotFiles());
    const of = (source: string) => resolveRepresentatives(graph, graph.teams.get(source)!);
    expect(of("teams/desk")).toEqual(["kit"]);
    expect(of("teams/desk/teams/press")).toEqual(["kit", "ivy"]);
    expect(of("")).toEqual(["mara", "kit"]);
    const explicit = graphOf({
      ...pilotFiles(),
      "teams/desk/Spawnfile": team("desk", "  - id: kit\n    ref: ../../agents/kit\n  - id: press\n    ref: ./teams/press",
        "mode: hierarchical\nlead: kit\nexternal: [press]")
    });
    expect(resolveRepresentatives(explicit, explicit.teams.get("teams/desk")!)).toEqual(["kit", "ivy"]);
    expect(() => resolveRepresentatives(graph, graph.teams.get("")!, [""])).toThrow(/Cycle detected/);
  });

  it("accepts inline agent members", () => {
    const graph = graphOf({
      Spawnfile: team("solo", "  - id: red\n    runtime: daimon\n    workspace:\n      docs:\n        system: ./red.md")
    });
    expect(graph.agents.get("red")?.source).toBe(".#red");
    expect(graph.agents.get("red")?.manifest.name).toBe("red");
  });

  it("refuses a missing root, an agent root and missing member manifests", () => {
    expect(() => graphOf({})).toThrow(/missing manifest Spawnfile/);
    expect(() => graphOf({ Spawnfile: agentManifest("solo") })).toThrow(/must be kind: team/);
    expect(() => graphOf({ Spawnfile: team("t", "  - id: a\n    ref: ./agents/a") }))
      .toThrow(/Team t member a references missing manifest agents\/a\/Spawnfile/);
  });

  it("refuses refs outside the exported tree", () => {
    expect(() => graphOf({ Spawnfile: team("t", "  - id: a\n    ref: ../agents/a") }))
      .toThrow(/outside the exported tree/);
  });

  it("refuses cyclic team refs", () => {
    const files = {
      Spawnfile: team("root", "  - id: a\n    ref: ./teams/a"),
      "teams/a/Spawnfile": team("a", "  - id: b\n    ref: ./teams/b"),
      "teams/a/teams/b/Spawnfile": team("b", "  - id: a\n    ref: ../..")
    };
    expect(() => graphOf(files)).toThrow(/Cycle detected while visiting \. -> teams\/a -> teams\/a\/teams\/b -> teams\/a/);
    expect(() => graphOf({ Spawnfile: team("root", "  - id: self\n    ref: .") })).toThrow(/Cycle detected/);
  });

  it("refuses one member id for two different agents", () => {
    const files = {
      Spawnfile: team("root", "  - id: a\n    ref: ./agents/a\n  - id: sub\n    ref: ./teams/sub"),
      "teams/sub/Spawnfile": team("sub", "  - id: a\n    ref: ./agents/a"),
      "agents/a/Spawnfile": agentManifest("a"),
      "teams/sub/agents/a/Spawnfile": agentManifest("a")
    };
    expect(() => graphOf(files)).toThrow(/Member id a is declared by different agents: agents\/a; teams\/sub\/agents\/a/);
  });

  it("refuses one agent under two slot ids and duplicate slots", () => {
    const shared = { "agents/a/Spawnfile": agentManifest("a") };
    expect(() => graphOf({ ...shared, Spawnfile: team("root", "  - id: a\n    ref: ./agents/a\n  - id: b\n    ref: ./agents/a") }))
      .toThrow(/fills different member slots/);
    expect(() => graphOf({ ...shared, Spawnfile: team("root", "  - id: a\n    ref: ./agents/a\n  - id: a\n    ref: ./agents/a") }))
      .toThrow(/duplicate member id: a/);
  });

  it("refuses unknown lead and external slots, missing runtime and external participants", () => {
    const shared = { "agents/a/Spawnfile": agentManifest("a") };
    const member = "  - id: a\n    ref: ./agents/a";
    expect(() => graphOf({ ...shared, Spawnfile: team("root", member, "mode: hierarchical\nlead: z") })).toThrow(/lead references unknown member z/);
    expect(() => graphOf({ ...shared, Spawnfile: team("root", member, "mode: swarm\nexternal: [z]") })).toThrow(/external references unknown member z/);
    expect(() => graphOf({ Spawnfile: team("root", member), "agents/a/Spawnfile": 'spawnfile_version: "0.1"\nkind: agent\nname: a\n' }))
      .toThrow(/must declare runtime/);
    expect(() => graphOf({ ...shared, Spawnfile: team("root", member,
      "mode: swarm\nexternal_participants:\n  - id: svc\n    kind: service\n    surfaces:\n      moltnet:\n        - network: lab\n          auth: { token_id: svc }\n          dms: { enabled: true }") }))
      .toThrow(/declares external_participants, which the browser organization does not support/);
  });

  it("refuses invalid manifests with the native error", () => {
    expect(() => graphOf({ Spawnfile: "kind: team\nname: x\n" })).toThrow(/Invalid Spawnfile manifest/);
  });

  it("refuses team nesting beyond the depth limit and too many agents", () => {
    const deep: Record<string, string> = {};
    let directory = "";
    for (let level = 0; level <= BROWSER_ORGANIZATION_LIMITS.maxTeamDepth; level += 1) {
      deep[`${directory}Spawnfile`] = team(`t${level}`, "  - id: next\n    ref: ./next");
      directory += "next/";
    }
    expect(() => graphOf(deep)).toThrow(/Team nesting exceeds 8 levels/);

    const count = BROWSER_ORGANIZATION_LIMITS.maxAgents + 1;
    const wide: Record<string, string> = {
      Spawnfile: team("wide", Array.from({ length: count }, (_, index) => `  - id: a${index}\n    ref: ./agents/a${index}`).join("\n"))
    };
    for (let index = 0; index < count; index += 1) wide[`agents/a${index}/Spawnfile`] = agentManifest(`a${index}`);
    expect(() => graphOf(wide)).toThrow(`has ${count} agents; the limit is ${BROWSER_ORGANIZATION_LIMITS.maxAgents}`);
  });
});
