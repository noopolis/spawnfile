import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { createBrowserOrganization } from "./createBrowserOrganization.js";

const root = fileURLToPath(new URL("../../examples/jungian-daimon-org/", import.meta.url));
const files = Object.fromEntries(globSync("**/Spawnfile", { cwd: root })
  .map((path) => [path.replaceAll("\\", "/"), readFileSync(`${root}${path}`, "utf8")]));

const council = (self: string): string[] => ["animus", "representative", "shadow"].map((part) => `${self}-${part}`);

describe.each([["luna", "selene"], ["selene", "luna"]])("jungian example: %s's private council", (self, other) => {
  const organization = createBrowserOrganization(files, { seed: "council" });
  const place = { network: `${self}_inner`, room: `${self}-council` };

  it("is a private room only its own members can read and write", () => {
    expect(organization.inspect().rooms.find((room) => room.room === place.room)).toMatchObject({
      members: council(self), readers: council(self), visibility: "private",
      write_policy: "members", writers: council(self)
    });
    for (const outsider of council(other)) {
      expect(organization.read(outsider, place)).toMatchObject({ reason: "not_reader", status: "denied" });
      expect(organization.send({ ...place, at_tick: 0, from: outsider, id: `intrusion-${outsider}`, text: "hello" }))
        .toMatchObject({ status: "denied" });
    }
    expect(organization.send({ ...place, at_tick: 0, from: `${self}-shadow`, id: `${self}-note`, text: "hello" }))
      .toMatchObject({ status: "delivered" });
  });

  it("has a memory bank no one outside the self can access", () => {
    expect(organization.agentIds.filter((agentId) => organization.canAccessMemory(agentId, `${self}-council`)))
      .toEqual(council(self));
  });
});
