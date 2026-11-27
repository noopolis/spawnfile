import { describe, expect, it } from "vitest";

import { agentManifest, pilotFiles } from "./pilot.test-helper.js";
import { resolveOrganizationGraph } from "./resolveOrganization.js";
import { resolveRooms } from "./rooms.js";

const roomsOf = (files: Record<string, string>) =>
  resolveRooms(resolveOrganizationGraph(new Map(Object.entries(files))));

const server = "    server:\n      mode: managed\n      listen: { bind: 127.0.0.1, port: 8787 }\n      store: { kind: memory }\n      auth: { mode: none }\n";
const attach = (rooms: string): string => `\nsurfaces:\n  moltnet:\n    - network: local\n      rooms: ${rooms}\n`;
const rootWith = (rooms: string, members = "  - id: mara\n    ref: ./agents/mara\n  - id: kit\n    ref: ./agents/kit"): string =>
  `spawnfile_version: "0.1"\nkind: team\nname: root\nmode: swarm\nmembers:\n${members}\nnetworks:\n  - id: local\n    provider: moltnet\n${server}    rooms:\n${rooms}`;

describe("resolveRooms", () => {
  it("binds declared members and child-team representatives", () => {
    const { bindings, rooms } = roomsOf(pilotFiles());
    const floor = rooms.find((room) => room.room === "floor");
    expect(floor).toEqual({
      declared_by: ["."], external_members: [], members: ["kit", "mara"], network: "local",
      readers: ["kit", "mara"], room: "floor", write_policy: "members", writers: ["kit", "mara"]
    });
    expect(bindings.get("mara")).toEqual([
      { network: "local", room: "floor", via: "declared", wake: "all" },
      { network: "local", room: "notices", via: "declared" }
    ]);
    expect(bindings.get("kit")).toEqual([{ network: "local", room: "floor", via: "representative", wake: "mentions" }]);
    expect(bindings.has("ivy")).toBe(false);
  });

  it("gives operator rooms no agent writers", () => {
    const notices = roomsOf(pilotFiles()).rooms.find((room) => room.room === "notices");
    expect(notices?.writers).toEqual([]);
    expect(notices?.readers).toEqual(["mara"]);
  });

  it("lists a member without a declared surface as a member that cannot write", () => {
    const { rooms } = roomsOf({
      Spawnfile: rootWith("      - id: hall\n        members: [mara, kit]\n"),
      "agents/mara/Spawnfile": agentManifest("mara", attach("{ hall: {} }")),
      "agents/kit/Spawnfile": agentManifest("kit")
    });
    expect(rooms[0].members).toEqual(["kit", "mara"]);
    expect(rooms[0].writers).toEqual(["mara"]);
  });

  it("lets every attached agent write a registered_agents room", () => {
    const { rooms } = roomsOf({
      Spawnfile: rootWith("      - id: commons\n        visibility: public\n        name: Commons\n        write_policy: registered_agents\n        members: [mara]\n      - id: side\n        members: [kit]\n"),
      "agents/mara/Spawnfile": agentManifest("mara", attach("{ commons: {} }")),
      "agents/kit/Spawnfile": agentManifest("kit", attach("{ side: {} }"))
    });
    const commons = rooms.find((room) => room.room === "commons");
    expect(commons).toMatchObject({ name: "Commons", readers: ["mara"], visibility: "public", writers: ["kit", "mara"] });
  });

  it("merges an overlay declaration of the same room and refuses conflicts", () => {
    const sub = (policy: string): string =>
      `spawnfile_version: "0.1"\nkind: team\nname: sub\nmode: swarm\nmembers:\n  - id: kit\n    ref: ../../agents/kit\nnetworks:\n  - id: local\n    provider: moltnet\n    rooms:\n      - id: hall\n${policy}        members: [kit]\n`;
    const files = (policy: string): Record<string, string> => ({
      Spawnfile: rootWith("      - id: hall\n        write_policy: members\n        members: [mara]\n", "  - id: mara\n    ref: ./agents/mara\n  - id: sub\n    ref: ./teams/sub"),
      "teams/sub/Spawnfile": sub(policy),
      "agents/mara/Spawnfile": agentManifest("mara", attach("{ hall: {} }")),
      "agents/kit/Spawnfile": agentManifest("kit", attach("{ hall: {} }"))
    });
    const merged = roomsOf(files("")).rooms[0];
    expect(merged.declared_by).toEqual([".", "teams/sub"]);
    expect(merged.writers).toEqual(["kit", "mara"]);
    expect(() => roomsOf(files("        write_policy: operators\n"))).toThrow(/conflicting write_policy: members; operators/);
  });

  it("refuses attachments to unknown networks or rooms and non-member attachments", () => {
    const files = (surface: string): Record<string, string> => ({
      Spawnfile: rootWith("      - id: hall\n        members: [kit]\n"),
      "agents/mara/Spawnfile": agentManifest("mara", surface),
      "agents/kit/Spawnfile": agentManifest("kit")
    });
    expect(() => roomsOf(files("\nsurfaces:\n  moltnet:\n    - network: other\n      rooms: { hall: {} }\n")))
      .toThrow(/unknown Moltnet network other on team root/);
    expect(() => roomsOf(files(attach("{ nope: {} }")))).toThrow(/unknown Moltnet room nope/);
    expect(() => roomsOf(files(attach("{ hall: {} }")))).toThrow(/member mara is not in that room/);
  });

  it("keeps a paired remote member out of the agent members", () => {
    const pairedServer = `${server}      pairings:\n        - id: north\n          remote_network_id: north\n          remote_network_name: North\n          remote_base_url: https://north.example\n          token_secret: NORTH_PAIRING_TOKEN\n`;
    const { rooms } = roomsOf({
      Spawnfile: `spawnfile_version: "0.1"\nkind: team\nname: root\nmode: swarm\nmembers:\n  - id: kit\n    ref: ./agents/kit\nnetworks:\n  - id: local\n    provider: moltnet\n${pairedServer}    rooms:\n      - id: hall\n        federation: all\n        members: [kit, "north:rae"]\n`,
      "agents/kit/Spawnfile": agentManifest("kit", attach("{ hall: {} }"))
    });
    expect(rooms[0]).toMatchObject({ external_members: ["north:rae"], members: ["kit"], writers: ["kit"] });
  });

  it("refuses a network without a server-bearing declaration", () => {
    const files = {
      Spawnfile: `spawnfile_version: "0.1"\nkind: team\nname: root\nmode: swarm\nmembers:\n  - id: kit\n    ref: ./agents/kit\nnetworks:\n  - id: local\n    provider: moltnet\n    rooms:\n      - id: hall\n        members: [kit]\n`,
      "agents/kit/Spawnfile": agentManifest("kit")
    };
    expect(() => roomsOf(files)).toThrow(/network local has no server-bearing declaration/);
  });

  it("refuses a child team that has no representative", () => {
    const files = {
      Spawnfile: rootWith("      - id: hall\n        members: [empty]\n", "  - id: empty\n    ref: ./teams/empty"),
      "teams/empty/Spawnfile": 'spawnfile_version: "0.1"\nkind: team\nname: empty\nmode: swarm\nmembers: []\n'
    };
    expect(() => roomsOf(files)).toThrow(/Team empty has no concrete representative for Moltnet room hall on root/);
  });
});
