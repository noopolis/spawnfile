import { describe, expect, it } from "vitest";

import { createBrowserOrganization } from "./createBrowserOrganization.js";
import { BROWSER_ORGANIZATION_LIMITS } from "./limits.js";
import { pilotFiles, say, set } from "./pilot.test-helper.js";

const wait = (weight = 1): unknown => ({ action: { type: "wait" }, weight });
const pilotDecisions = [
  { agent: "mara", choices: [say("floor", "Please print the evening edition.")], id: "mara-asks", tick: 0 },
  { agent: "kit", choices: [say("floor", "On it.")], id: "kit-replies", tick: 1 },
  { agent: "ivy", choices: [say("floor", "Can I help?")], id: "ivy-intrudes", tick: 1 },
  { agent: "mara", choices: [say("notices", "Edition ready.")], id: "mara-notice", tick: 2 },
  { agent: "kit", choices: [set("printed", 1)], id: "kit-prints", tick: 2 },
  { agent: "mara", choices: [wait()], id: "mara-waits", tick: 2 },
  { agent: "kit", choices: [set("mood", 0.25), set("mood", 0.75), wait(0)], id: "kit-mood", tick: 3 }
];

describe("createBrowserOrganization", () => {
  it("resolves the pilot organization with shared memberships", () => {
    const organization = createBrowserOrganization(pilotFiles(pilotDecisions), { seed: "evening" });
    expect(organization.agentIds).toEqual(["ivy", "kit", "mara"]);
    const inspection = organization.inspect();
    expect(inspection.name).toBe("pilot");
    expect(inspection.policy).toEqual({ decisions: 7, present: true });
    expect(inspection.limits).toBe(BROWSER_ORGANIZATION_LIMITS);
    expect(inspection.teams.map((team) => [team.source, team.mode, team.representatives])).toEqual([
      [".", "swarm", ["mara", "kit"]],
      ["teams/desk", "hierarchical", ["kit"]],
      ["teams/desk/teams/press", "swarm", ["kit", "ivy"]]
    ]);
    expect(inspection.teams[1]).toMatchObject({
      lead: "kit",
      members: [{ id: "kit", kind: "agent", source: "agents/kit" }, { id: "press", kind: "team", source: "teams/desk/teams/press" }]
    });
    expect(inspection.agents.find((agent) => agent.id === "kit")).toEqual({
      id: "kit",
      memberships: [
        { slot: "kit", team: "teams/desk", teamName: "desk" },
        { slot: "kit", team: "teams/desk/teams/press", teamName: "press" }
      ],
      memoryBanks: [],
      name: "kit",
      principal_id: "agent:kit",
      rooms: [{ network: "local", room: "floor", via: "representative", wake: "mentions" }],
      runtime: { name: "openclaw" },
      source: "agents/kit",
      tools: []
    });
    expect(Object.isFrozen(inspection.rooms[0].writers)).toBe(true);
  });

  it("runs the two-agent pilot with delivered messages, denials and a world act", () => {
    const organization = createBrowserOrganization(pilotFiles(pilotDecisions), { seed: "evening" });
    expect(organization.step(0)).toEqual({
      actions: [],
      messages: [{
        at_tick: 0, from: "mara", id: "browser-agent:mara-asks", network: "local", room: "floor",
        seq: 1, status: "delivered", text: "Please print the evening edition."
      }],
      wakes: []
    });
    expect(organization.step(1).messages).toMatchObject([
      { from: "kit", seq: 2, status: "delivered" },
      { from: "ivy", reason: "not_member", status: "denied" }
    ]);
    expect(organization.step(2)).toEqual({
      actions: [{
        act_id: "browser-agent:kit-prints", action: "variable:set", actor: "kit", at_tick: 2,
        principal_id: "agent:kit", value: 1, variable: "printed"
      }],
      messages: [{
        at_tick: 2, from: "mara", id: "browser-agent:mara-notice", network: "local", reason: "operators_only",
        room: "notices", status: "denied", text: "Edition ready."
      }],
      wakes: []
    });
    expect(organization.step(9)).toEqual({ actions: [], messages: [], wakes: [] });

    const kitView = organization.read("kit");
    expect(kitView).toMatchObject({ messages: [{ from: "mara", seq: 1 }, { from: "kit", seq: 2 }], status: "ok" });
    expect(organization.read("mara")).toEqual({ ...kitView, account: "mara" });
    expect(organization.read("ivy")).toEqual({ account: "ivy", messages: [], status: "ok" });
    expect(organization.read("ivy", { network: "local", room: "floor" })).toMatchObject({ reason: "not_reader" });
  });

  it("deduplicates a replayed tick and starts clean after reset", () => {
    const organization = createBrowserOrganization(pilotFiles(pilotDecisions), { seed: "evening" });
    expect(organization.step(0).messages[0].status).toBe("delivered");
    expect(organization.step(0).messages[0]).toMatchObject({ reason: "duplicate", status: "denied" });
    expect(organization.step(2).actions).toEqual(organization.step(2).actions);
    organization.reset();
    expect(organization.read("mara")).toMatchObject({ messages: [] });
    expect(organization.step(0).messages[0]).toMatchObject({ seq: 1, status: "delivered" });
  });

  it("guards manual sends with the same grants", () => {
    const organization = createBrowserOrganization(pilotFiles(), { seed: "evening" });
    expect(organization.inspect().policy).toEqual({ decisions: 0, present: false });
    const message = { at_tick: 4, from: "kit", id: "manual-1", network: "local", room: "floor", text: "Manual." };
    expect(organization.send(message)).toMatchObject({ seq: 1, status: "delivered" });
    expect(organization.send({ ...message, from: "ivy", id: "manual-2" })).toMatchObject({ reason: "not_member" });
  });

  it("gives the same run for the same seed and varies weighted choices across seeds", () => {
    const run = (seed: string) => {
      const organization = createBrowserOrganization(pilotFiles(pilotDecisions), { seed });
      return [0, 1, 2, 3].map((tick) => organization.step(tick));
    };
    expect(run("evening")).toEqual(run("evening"));
    const moods = new Set<number>();
    for (let index = 0; index < 24; index += 1) {
      const result = run(`seed-${index}`);
      expect(result.slice(0, 3)).toEqual(run("evening").slice(0, 3));
      moods.add(result[3].actions[0].value);
    }
    expect([...moods].sort()).toEqual([0.25, 0.75]);
  });

  it("keeps one weighted decision independent of the others", () => {
    const mood = pilotDecisions.at(-1);
    const alone = createBrowserOrganization(pilotFiles([mood]), { seed: "evening" }).step(3).actions;
    const together = createBrowserOrganization(pilotFiles([...pilotDecisions].reverse()), { seed: "evening" }).step(3).actions;
    expect(together).toEqual(alone);
  });

  it("accepts normalized file keys and refuses malformed inputs", () => {
    const files = pilotFiles();
    const prefixed = Object.fromEntries(Object.entries(files).map(([key, text]) => [`./${key}`, text]));
    expect(createBrowserOrganization(prefixed, { seed: "s" }).agentIds).toEqual(["ivy", "kit", "mara"]);
    expect(() => createBrowserOrganization(files, { seed: "" })).toThrow(/seed must be a non-empty string/);
    expect(() => createBrowserOrganization(files, undefined as never)).toThrow(/seed/);
    expect(() => createBrowserOrganization(null as never, { seed: "s" })).toThrow(/files must be a map/);
    expect(() => createBrowserOrganization({ ...files, "./Spawnfile": files.Spawnfile }, { seed: "s" })).toThrow(/supplied twice/);
    expect(() => createBrowserOrganization({ ...files, "notes.bin": 7 as never }, { seed: "s" })).toThrow(/must be text/);
    expect(() => createBrowserOrganization({ ...files, "../escape": "x" }, { seed: "s" })).toThrow(/leaves the export tree/);
    const many = Object.fromEntries(Array.from({ length: BROWSER_ORGANIZATION_LIMITS.maxFiles + 1 }, (_, index) => [`f${index}`, ""]));
    expect(() => createBrowserOrganization(many, { seed: "s" })).toThrow(/the limit is 4096/);
    const organization = createBrowserOrganization(files, { seed: "s" });
    expect(() => organization.step(-1)).toThrow(/non-negative integer/);
    expect(() => organization.step(1.5)).toThrow(/non-negative integer/);
    expect(() => createBrowserOrganization({ ...files, "browser-agents.json": "{" }, { seed: "s" })).toThrow(/Invalid browser-agents.json/);
  });
});

it("uses public readings and earlier messages that the deciding agent can read", () => {
  const organization = createBrowserOrganization(pilotFiles([
    { id: "brief", agent: "mara", tick: 0, choices: [say("floor", "Stand by")] },
    { id: "same", agent: "kit", tick: 0, when: { message: { network: "local", room: "floor" } }, choices: [say("floor", "Same tick")] },
    { id: "rain", agent: "kit", tick: 1, when: { variable: "rain", above: 0.5 }, choices: [say("floor", "Rain")] },
    { id: "reply", agent: "kit", tick: 1, when: { message: { network: "local", room: "floor", from: "mara" } }, choices: [say("floor", "Received")] },
    { id: "private", agent: "ivy", tick: 1, when: { message: { network: "local", room: "floor" } }, choices: [set("printed", 1)] },
  ]), { seed: "day" });
  expect(organization.step(0).messages.map(m => m.text)).toEqual(["Stand by"]);
  expect(organization.step(1, { rain: 0.9 })).toMatchObject({ actions: [], messages: [{ text: "Rain" }, { text: "Received" }] });
  expect(() => createBrowserOrganization(pilotFiles(), { seed: "day", root: "../outside" })).toThrow(/outside|leaves/);
  expect(createBrowserOrganization(pilotFiles(), { seed: "day", root: "teams/desk" }).agentIds).toContain("kit");
});
