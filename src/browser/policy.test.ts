import { describe, expect, it } from "vitest";

import { pilotPolicy, say, set } from "./pilot.test-helper.js";
import { type BrowserScriptedDecision, chooseAction, parseBrowserAgentPolicy } from "./policy.js";

const agents = ["kit", "mara", "Agent-7"];
const parse = (decisions: unknown[]) => parseBrowserAgentPolicy(pilotPolicy(decisions), agents);
const decision = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ agent: "mara", choices: [{ action: { type: "wait" }, weight: 1 }], id: "d1", tick: 0, ...overrides });

describe("browser agent policy", () => {
  it("parses set, say and wait decisions", () => {
    const policy = parse([decision({ choices: [set("printed", 1), say("floor", "hi", 2), { action: { type: "wait" }, weight: 0 }] })]);
    const first = policy.decisions[0];
    if (first === undefined || !("choices" in first)) throw Error("expected a scripted decision");
    expect(first.choices.map((choice) => choice.action.type)).toEqual(["set", "say", "wait"]);
  });

  it.each([
    ["not json", "{", /Invalid browser-agents.json/],
    ["wrong version", JSON.stringify({ decisions: [], version: 2 }), /version/],
    ["unknown key", JSON.stringify({ decisions: [], extra: true, version: 1 }), /document/],
    ["unknown action", pilotPolicy([decision({ choices: [{ action: { type: "move" }, weight: 1 }] })]), /decisions\.0\.choices\.0\.action/],
    ["negative weight", pilotPolicy([decision({ choices: [{ action: { type: "wait" }, weight: -1 }] })]), /weight/],
    ["fractional tick", pilotPolicy([decision({ tick: 1.5 })]), /tick/],
    ["bad variable", pilotPolicy([decision({ choices: [set("Bad Var", 1)] })]), /Simfile identifier/],
    ["non-numeric value", pilotPolicy([decision({ choices: [{ action: { type: "set", value: "1", variable: "x" }, weight: 1 }] })]), /value/],
    ["bad id", pilotPolicy([decision({ id: " spaced" })]), /id must start/],
    ["no choices", pilotPolicy([decision({ choices: [] })]), /choices/],
    ["duplicate id", pilotPolicy([decision(), decision()]), /decision d1 is declared twice/],
    ["unknown agent", pilotPolicy([decision({ agent: "nobody" })]), /unknown agent nobody/],
    ["all zero weights", pilotPolicy([decision({ choices: [{ action: { type: "wait" }, weight: 0 }] })]), /positive weight/],
    ["actor not a fed_by id", pilotPolicy([decision({ agent: "Agent-7", choices: [set("x", 1)] })]), /not a valid Simfile fed_by actor id/]
  ])("refuses %s", (_name, source, message) => {
    expect(() => parseBrowserAgentPolicy(source, agents)).toThrow(message);
  });

  it("accepts a mind decision with no choices", () => {
    const policy = parse([decision({ type: "mind", choices: undefined })]);
    expect(policy.decisions[0]).toMatchObject({ type: "mind", id: "d1" });
  });

  it("lets an agent that is not a fed_by id still speak", () => {
    expect(parse([decision({ agent: "Agent-7", choices: [say("floor", "hi")] })]).decisions).toHaveLength(1);
  });

  it("treats one positive weight as a script for every seed", () => {
    const scripted = parse([decision({ choices: [set("x", 0, 0), set("x", 1, 5), { action: { type: "wait" }, weight: 0 }] })]).decisions[0] as BrowserScriptedDecision;
    for (const seed of ["a", "b", "c", "d", "e"]) {
      expect(chooseAction(scripted, seed)).toEqual({ type: "set", value: 1, variable: "x" });
    }
  });

  it("draws weighted choices once per seed and decision, close to their weights", () => {
    const template = parse([decision({ choices: [set("x", 0, 1), set("x", 1, 3)] })]).decisions[0] as BrowserScriptedDecision;
    let ones = 0;
    for (let index = 0; index < 2000; index += 1) {
      const weighted: BrowserScriptedDecision = { ...template, id: `d${index}` };
      const action = chooseAction(weighted, "seed");
      expect(chooseAction(weighted, "seed")).toEqual(action);
      if (action.type === "set" && action.value === 1) ones += 1;
    }
    expect(ones / 2000).toBeGreaterThan(0.7);
    expect(ones / 2000).toBeLessThan(0.8);
  });
});
