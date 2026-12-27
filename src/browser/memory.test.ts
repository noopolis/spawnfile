import { describe, expect, it } from "vitest";

import { createBrowserOrganization } from "./createBrowserOrganization.js";
import { agentManifest, pilotFiles } from "./pilot.test-helper.js";

const member = (id: string, ref: string): string => `  - { id: ${id}, ref: ${ref} }`;
const bank = (id: string, options: { members?: string[]; store?: string } = {}): string => [
  `  - id: ${id}`,
  ...(options.members ? [`    access: { members: [${options.members.join(", ")}] }`] : []),
  `    store: ${options.store ?? "{ kind: memory }"}`
].join("\n");
const team = (name: string, members: string[], banks: string[], mode = "mode: swarm"): string => [
  'spawnfile_version: "0.1"', "kind: team", `name: ${name}`, mode, "members:", ...members,
  ...(banks.length > 0 ? ["memory:", ...banks] : [])
].join("\n");

const parts = ["ego", "persona", "shadow", "self"];

/** One outside agent and one Jungian self whose only external representative is `ego`. */
const councilFiles = (rootBanks: string[], lunaBanks: string[] = []): Record<string, string> => ({
  "Spawnfile": team("org", [member("mara", "./agents/mara"), member("luna", "./teams/luna")], rootBanks),
  "agents/mara/Spawnfile": agentManifest("mara", ["memory:", bank("diary")].join("\n")),
  "teams/luna/Spawnfile": team("luna", parts.map((part) => member(part, `./agents/${part}`)), lunaBanks,
    "mode: hierarchical\nlead: ego\nexternal: [ego]"),
  ...Object.fromEntries(parts.map((part) => [`teams/luna/agents/${part}/Spawnfile`, agentManifest(part)]))
});

const organizationOf = (files: Record<string, string>) => createBrowserOrganization(files, { seed: "memory" });

const council = () => organizationOf(councilFiles(
  [bank("org-life"), bank("org-luna", { members: ["luna"] }), bank("org-mara", { members: ["mara"] })],
  [bank("luna-life"), bank("luna-listed", { members: parts }), bank("luna-shadow", { members: ["shadow"] })]
));

const allowed = (organization: ReturnType<typeof council>, ref: string): string[] =>
  organization.agentIds.filter((agentId) => organization.canAccessMemory(agentId, ref));

describe("browser memory banks", () => {
  it("lets a parent bank reach a child team's representative and denies its private members", () => {
    const organization = council();
    expect(allowed(organization, "org-life")).toEqual(["ego", "mara"]);
    expect(allowed(organization, "org-luna")).toEqual(["ego"]);
    expect(allowed(organization, "org-mara")).toEqual(["mara"]);
    expect(organization.canAccessMemory("shadow", "org-life")).toBe(false);
  });

  it("denies outsiders on a team bank and unlisted members on a restricted one", () => {
    const organization = council();
    expect(allowed(organization, "luna-life")).toEqual([...parts].sort());
    expect(allowed(organization, "luna-listed")).toEqual([...parts].sort());
    expect(allowed(organization, "luna-shadow")).toEqual(["shadow"]);
    expect(organization.canAccessMemory("mara", "luna-life")).toBe(false);
    expect(organization.canAccessMemory("ego", "luna-shadow")).toBe(false);
  });

  it("keeps an agent bank to its owner and denies unknown names", () => {
    const organization = council();
    expect(allowed(organization, "diary")).toEqual(["mara"]);
    expect(organization.canAccessMemory("nobody", "org-life")).toBe(false);
    expect(organization.canAccessMemory("luna", "luna-life")).toBe(false);
    expect(organization.canAccessMemory("mara", "missing")).toBe(false);
  });

  it("reports frozen, sorted access facts that match the check", () => {
    const organization = council();
    const { agents, memoryBanks } = organization.inspect();
    expect(memoryBanks.map((entry) => entry.ref)).toEqual([
      "diary", "luna-life", "luna-listed", "luna-shadow", "org-life", "org-luna", "org-mara"
    ]);
    expect(memoryBanks.find((entry) => entry.id === "diary")).toEqual({
      id: "diary", members: ["mara"], ownerId: "mara", ownerKind: "agent",
      persistenceMode: "ephemeral", ref: "diary", scope: "agent"
    });
    expect(memoryBanks.find((entry) => entry.id === "org-life")).toMatchObject({
      members: ["ego", "mara"], ownerId: ".", ownerKind: "team", scope: "team"
    });
    expect(memoryBanks.find((entry) => entry.id === "luna-shadow")).toMatchObject({
      members: ["shadow"], ownerId: "teams/luna", scope: "members"
    });
    expect(Object.isFrozen(memoryBanks) && Object.isFrozen(memoryBanks[0]?.members)).toBe(true);
    for (const agent of agents) {
      expect(agent.memoryBanks).toEqual(memoryBanks
        .filter((entry) => organization.canAccessMemory(agent.id, entry.ref)).map((entry) => entry.ref));
    }
  });

  it("omits secrets, paths, volume names and index endpoints", () => {
    const { memoryBanks } = organizationOf(councilFiles([
      bank("pg", { store: "{ kind: postgres, dsn_secret: HIDDEN_DSN }" }),
      bank("lite", {
        store: "{ kind: sqlite, path: /srv/hidden/memory.sqlite, persistence: { mode: durable, mount: /srv/hidden, name: hidden-volume } }"
      }) + "\n    index: { vector: { enabled: true, model: hidden-model, base_url: \"http://hidden.internal:11434\" } }",
      bank("scratch", { store: "{ kind: json, persistence: { mode: ephemeral } }" }),
      bank("plain", { store: "{ kind: json }" })
    ])).inspect();
    expect(Object.fromEntries(memoryBanks.map((entry) => [entry.id, entry.persistenceMode]))).toEqual({
      diary: "ephemeral", lite: "durable", pg: "durable", plain: "durable", scratch: "ephemeral"
    });
    expect(JSON.stringify(memoryBanks)).not.toMatch(/hidden|dsn|\/srv|http/iu);
    for (const entry of memoryBanks) {
      expect(Object.keys(entry).sort())
        .toEqual(["id", "members", "ownerId", "ownerKind", "persistenceMode", "ref", "scope"]);
    }
  });

  it("qualifies refs when owners reuse a bank id and denies the ambiguous plain id", () => {
    const organization = organizationOf(councilFiles([bank("life")], [bank("life", { members: ["shadow"] })]));
    expect(organization.inspect().memoryBanks.map((entry) => entry.ref))
      .toEqual(["diary", "team:./life", "team:teams/luna/life"]);
    expect(allowed(organization, "team:./life")).toEqual(["ego", "mara"]);
    expect(allowed(organization, "team:teams/luna/life")).toEqual(["shadow"]);
    expect(allowed(organization, "life")).toEqual([]);
  });

  it("follows representatives through nested teams", () => {
    const files = pilotFiles();
    const organization = organizationOf({ ...files, Spawnfile: `${files.Spawnfile}memory:\n${bank("shared")}\n` });
    expect(allowed(organization, "shared")).toEqual(["kit", "mara"]);
  });

  it("grants an empty access list to no one and refuses unknown slots", () => {
    expect(allowed(organizationOf(councilFiles([bank("sealed", { members: [] })])), "sealed")).toEqual([]);
    expect(() => organizationOf(councilFiles([bank("org", { members: ["shadow"] })])))
      .toThrow(/memory org access references unknown member shadow/);
  });

  it("reports no banks when none are declared", () => {
    const { agents, memoryBanks } = organizationOf(pilotFiles()).inspect();
    expect(memoryBanks).toEqual([]);
    expect(agents.every((agent) => agent.memoryBanks.length === 0)).toBe(true);
  });
});
