import { describe, expect, it } from "vitest";

import type { MemoryBank } from "../manifest/index.js";

import {
  resolveDeclaredMemoryBanks,
  resolvePlanMemoryAccess
} from "./memoryResolution.js";
import type {
  CompilePlan,
  ResolvedAgentNode,
  ResolvedMemoryBank,
  ResolvedTeamNode
} from "./types.js";

const bank = (
  id: string,
  overrides: Partial<MemoryBank> = {}
): MemoryBank => ({
  id,
  store: { kind: "memory" },
  ...overrides
});

const agent = (name: string): ResolvedAgentNode => ({
  description: "",
  docs: [],
  env: {},
  execution: undefined,
  kind: "agent",
  mcpServers: [],
  name,
  policyMode: null,
  policyOnDegrade: null,
  runtime: { name: "picoclaw", options: {} },
  secrets: [],
  skills: [],
  source: `/org/${name}/Spawnfile`,
  subagents: []
});

const team = (members: ResolvedTeamNode["members"]): ResolvedTeamNode => ({
  description: "",
  docs: [],
  external: [],
  kind: "team",
  lead: null,
  members,
  mode: "swarm",
  name: "group",
  policyMode: null,
  policyOnDegrade: null,
  shared: { env: {}, mcpServers: [], secrets: [], skills: [] },
  source: "/org/Spawnfile"
});

const plan = (
  group: ResolvedTeamNode,
  agents: ResolvedAgentNode[],
  childTeams: ResolvedTeamNode[] = []
): CompilePlan => ({
  edges: [],
  nodes: [
    { id: "team:group", kind: "team", runtimeName: null, slug: "group", value: group },
    ...childTeams.map((value) => ({
      id: `team:${value.name}`,
      kind: "team" as const,
      runtimeName: null,
      slug: value.name,
      value
    })),
    ...agents.map((value) => ({
      id: `agent:${value.name}`,
      kind: "agent" as const,
      runtimeName: "picoclaw",
      slug: value.name,
      value
    }))
  ],
  root: group.source,
  runtimes: {}
});

describe("memory resolution", () => {
  it("resolves defaults and every supported memory-store shape", () => {
    expect(resolveDeclaredMemoryBanks(undefined, "/org/Spawnfile", "team", "Group"))
      .toEqual([]);
    const resolved = resolveDeclaredMemoryBanks([
      bank("defaults"),
      bank("sqlite", {
        access: { members: ["alpha"] },
        consolidation: { mode: "scheduled", schedule: "6h", summarize_after_events: 50 },
        index: {
          graph: { enabled: true, kind: "entity_graph" },
          lexical: { enabled: false, engine: "sqlite_fts" },
          rerank: { enabled: true },
          vector: {
            base_url: "http://127.0.0.1:11434",
            dimensions: 768,
            enabled: true,
            model: "embedding-model",
            provider: "ollama",
            timeout_ms: 500
          }
        },
        retention: { forgetting: "ttl", ttl: "30d" },
        store: {
          kind: "sqlite",
          path: "/data/memory.sqlite",
          persistence: { mode: "durable", mount: "/data", name: "memory-data" }
        }
      }),
      bank("json", { store: { kind: "json" } }),
      bank("postgres", { store: { dsn_secret: "MEMORY_DSN", kind: "postgres" } })
    ], "/org/Spawnfile", "team", "Research Group");

    expect(resolved[0]).toMatchObject({
      consolidation: { mode: "disabled" },
      index: {
        graph: { enabled: false },
        lexical: { enabled: true },
        rerank: { enabled: false },
        vector: { enabled: false }
      },
      retention: { forgetting: "manual" },
      store: { kind: "memory" }
    });
    expect(resolved[1]).toMatchObject({
      access: { members: ["alpha"] },
      consolidation: { mode: "scheduled", schedule: "6h", summarize_after_events: 50 },
      index: {
        graph: { enabled: true, kind: "entity_graph" },
        lexical: { enabled: false, engine: "sqlite_fts" },
        vector: { dimensions: 768, model: "embedding-model", provider: "ollama", timeout_ms: 500 }
      },
      retention: { forgetting: "ttl", ttl: "30d" },
      store: {
        kind: "sqlite",
        path: "/data/memory.sqlite",
        persistence: { mode: "durable", mount: "/data", name: "memory-data" }
      }
    });
    expect(resolved[2]?.store).toEqual({
      kind: "json",
      path: "/var/lib/spawnfile/memory/research-group/json/memory.jsonl",
      persistence: { mode: "durable" }
    });
    expect(resolved[3]?.store).toEqual({ dsn_secret: "MEMORY_DSN", kind: "postgres" });
  });

  it("assigns private and shared banks and deduplicates access", () => {
    const alpha = agent("alpha");
    alpha.memory = resolveDeclaredMemoryBanks(
      [bank("private")],
      alpha.source,
      "agent",
      alpha.name
    );
    const group = team([
      { id: "alpha", kind: "agent", nodeSource: alpha.source, runtimeName: "picoclaw" }
    ]);
    group.memory = resolveDeclaredMemoryBanks([
      bank("shared"),
      bank("selected", { access: { members: ["alpha", "alpha"] } })
    ], group.source, "team", group.name);
    const current = plan(group, [alpha]);

    resolvePlanMemoryAccess(current);
    expect(current.memoryAccess).toHaveLength(3);
    expect(alpha.memoryAccess?.map((entry) => entry.bank.id).sort())
      .toEqual(["private", "selected", "shared"]);
    expect(alpha.memoryAccess?.find((entry) => entry.bank.id === "selected"))
      .toMatchObject({ declaringKind: "team", slotId: "alpha" });
  });

  it("leaves plans without banks unchanged and rejects unresolved member access", () => {
    const alpha = agent("alpha");
    const empty = plan(team([
      { id: "alpha", kind: "agent", nodeSource: alpha.source, runtimeName: "picoclaw" }
    ]), [alpha]);
    resolvePlanMemoryAccess(empty);
    expect(empty.memoryAccess).toBeUndefined();

    const unknown = structuredClone(empty);
    const unknownTeam = unknown.nodes[0]!.value as ResolvedTeamNode;
    unknownTeam.memory = [{
      ...resolveDeclaredMemoryBanks([bank("shared")], unknownTeam.source, "team", unknownTeam.name)[0]!,
      access: { members: ["missing"] }
    }];
    expect(() => resolvePlanMemoryAccess(unknown)).toThrow(/unknown member missing/);

    const missingAgent = structuredClone(empty);
    const missingTeam = missingAgent.nodes[0]!.value as ResolvedTeamNode;
    missingTeam.members[0]!.nodeSource = "/org/absent/Spawnfile";
    missingTeam.memory = resolveDeclaredMemoryBanks(
      [bank("shared")],
      missingTeam.source,
      "team",
      missingTeam.name
    ) as ResolvedMemoryBank[];
    expect(() => resolvePlanMemoryAccess(missingAgent)).toThrow(/Unable to resolve agent member alpha/);
  });

  describe("nested teams", () => {
    const slots = (...agents: ResolvedAgentNode[]): ResolvedTeamNode["members"] =>
      agents.map((value) => ({
        id: value.name, kind: "agent", nodeSource: value.source, runtimeName: "picoclaw"
      }));
    const teamSlot = (value: ResolvedTeamNode): ResolvedTeamNode["members"][number] =>
      ({ id: value.name, kind: "team", nodeSource: value.source, runtimeName: null });
    const childTeam = (
      name: string,
      members: ResolvedTeamNode["members"],
      overrides: Partial<ResolvedTeamNode> = {}
    ): ResolvedTeamNode => ({ ...team(members), name, source: `/org/teams/${name}/Spawnfile`, ...overrides });
    const withBanks = (value: ResolvedTeamNode, banks: MemoryBank[]): ResolvedTeamNode => {
      value.memory = resolveDeclaredMemoryBanks(banks, value.source, "team", value.name);
      return value;
    };
    const readers = (current: CompilePlan, bankId: string): string[] =>
      (current.memoryAccess ?? [])
        .filter((entry) => entry.bank.id === bankId)
        .map((entry) => entry.agentSource.split("/")[2]!)
        .sort();

    const councilPlan = (): { current: CompilePlan; agents: Record<string, ResolvedAgentNode> } => {
      const [ego, persona, shadow, self, mara] = ["ego", "persona", "shadow", "self", "mara"].map(agent);
      const luna = withBanks(childTeam("luna", slots(ego!, persona!, shadow!, self!), {
        external: ["ego"], externalExplicit: true, lead: "ego", mode: "hierarchical"
      }), [
        bank("luna-life"),
        bank("luna-listed", { access: { members: ["ego", "persona", "shadow", "self"] } }),
        bank("luna-shadow", { access: { members: ["shadow"] } })
      ]);
      const org = withBanks(team([...slots(mara!), teamSlot(luna)]), [
        bank("org"),
        bank("org-luna", { access: { members: ["luna"] } }),
        bank("org-mara", { access: { members: ["mara"] } })
      ]);
      const current = plan(org, [ego!, persona!, shadow!, self!, mara!], [luna]);
      resolvePlanMemoryAccess(current);
      return { agents: { ego: ego!, mara: mara!, shadow: shadow! }, current };
    };

    it("gives a parent bank to the child team's representatives and never its private members", () => {
      const { agents, current } = councilPlan();
      expect(readers(current, "org")).toEqual(["ego", "mara"]);
      expect(readers(current, "org-luna")).toEqual(["ego"]);
      expect(readers(current, "org-mara")).toEqual(["mara"]);
      expect(agents.ego!.memoryAccess?.find((entry) => entry.bank.id === "org"))
        .toMatchObject({ declaringKind: "team", slotId: "ego", source: "/org/Spawnfile" });
      expect(agents.shadow!.memoryAccess?.map((entry) => entry.bank.id))
        .toEqual(["luna-life", "luna-listed", "luna-shadow"]);
    });

    it("keeps a child team's own banks inside that team and its access list", () => {
      const { agents, current } = councilPlan();
      expect(readers(current, "luna-life")).toEqual(["ego", "persona", "self", "shadow"]);
      expect(readers(current, "luna-listed")).toEqual(["ego", "persona", "self", "shadow"]);
      expect(readers(current, "luna-shadow")).toEqual(["shadow"]);
      expect(agents.mara!.memoryAccess?.map((entry) => entry.bank.id).sort()).toEqual(["org", "org-mara"]);
    });

    it("follows representatives through several levels and swarm fallback", () => {
      const [kit, ivy, hidden] = ["kit", "ivy", "hidden"].map(agent);
      const press = childTeam("press", slots(kit!, ivy!));
      const desk = childTeam("desk", [teamSlot(press), ...slots(hidden!)], {
        lead: "press", mode: "hierarchical"
      });
      const current = plan(withBanks(team([teamSlot(desk)]), [bank("org")]), [kit!, ivy!, hidden!], [desk, press]);
      resolvePlanMemoryAccess(current);
      expect(readers(current, "org")).toEqual(["ivy", "kit"]);
      expect(hidden!.memoryAccess).toBeUndefined();
    });

    it("rejects an unresolved child team and a representative cycle", () => {
      const missing = childTeam("missing", []);
      expect(() => resolvePlanMemoryAccess(plan(withBanks(team([teamSlot(missing)]), [bank("org")]), [])))
        .toThrow(/Unable to resolve team member missing/);

      const loop = childTeam("loop", []);
      const org = withBanks(team([teamSlot(loop)]), [bank("org")]);
      loop.members = [{ id: "back", kind: "team", nodeSource: org.source, runtimeName: null }];
      expect(() => resolvePlanMemoryAccess(plan(org, [], [loop]))).toThrow(/Cycle detected/);
    });
  });
});
