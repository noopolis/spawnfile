import { describe, expect, it } from "vitest";

import { createBrowserOrganization } from "./createBrowserOrganization.js";
import { pilotFiles } from "./pilot.test-helper.js";

const files = pilotFiles([
  { type: "mind", agent: "mara", id: "mara-speak", tick: 0 },
  { agent: "ivy", choices: [{ action: { type: "wait" }, weight: 1 }], id: "ivy-wait", tick: 0 },
  {
    type: "mind", agent: "kit", id: "kit-reply", tick: 1,
    when: { message: { network: "local", room: "floor", from: "mara" } }
  }
]);

describe("mind decisions", () => {
  it("wakes a mind, holds the next tick, then applies the host answer", () => {
    const organization = createBrowserOrganization(files, { seed: "evening" });
    const first = organization.step(0);
    expect(first.wakes).toEqual([{ decision_id: "mara-speak", agent: "mara", tick: 0, reason: "scheduled" }]);
    expect(first.actions).toEqual([]);
    expect(() => organization.step(1)).toThrow(/resolve mind decision/);
    const spoken = organization.resolve("mara-speak", [{ type: "say", network: "local", room: "floor", text: "Please print." }], 0);
    expect(spoken.messages).toMatchObject([{ from: "mara", status: "delivered", text: "Please print." }]);
    const second = organization.step(1);
    expect(second.wakes).toEqual([{ decision_id: "kit-reply", agent: "kit", tick: 1, reason: "message" }]);
    expect(organization.read("kit").status).toBe("ok");
    const acted = organization.resolve("kit-reply", [{ type: "set", variable: "printed", value: 1 }], 1);
    expect(acted.actions).toMatchObject([{ actor: "kit", variable: "printed", value: 1, at_tick: 1 }]);
    expect(organization.step(2).wakes).toEqual([]);
  });

  it("refuses a second answer and a tick that does not match", () => {
    const organization = createBrowserOrganization(files, { seed: "evening" });
    organization.step(0);
    expect(() => organization.resolve("mara-speak", [{ type: "wait" }], 1)).toThrow(/at_tick/);
    organization.resolve("mara-speak", [{ type: "wait" }], 0);
    expect(() => organization.resolve("mara-speak", [{ type: "wait" }], 0)).toThrow(/already resolved/);
  });
});
