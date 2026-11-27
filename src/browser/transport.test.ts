import { describe, expect, it } from "vitest";

import { BROWSER_ORGANIZATION_LIMITS } from "./limits.js";
import { createRoomTransport } from "./transport.js";
import type { BrowserMessageInput, BrowserRoom } from "./types.js";

const room = (overrides: Partial<BrowserRoom>): BrowserRoom => ({
  declared_by: ["."], external_members: [], members: ["kit", "mara"], network: "local", readers: ["mara"],
  room: "floor", write_policy: "members", writers: ["mara"], ...overrides
});
const rooms = [
  room({}),
  room({ members: ["mara"], readers: ["mara"], room: "notices", write_policy: "operators", writers: [] }),
  room({ members: ["kit"], readers: ["kit"], room: "commons", write_policy: "registered_agents", writers: ["kit", "mara"] })
];
const message = (overrides: Partial<BrowserMessageInput> = {}): BrowserMessageInput =>
  ({ at_tick: 0, from: "mara", id: "m1", network: "local", room: "floor", text: "hello", ...overrides });
const transport = () => createRoomTransport(rooms, ["ivy", "kit", "mara"]);

describe("browser room transport", () => {
  it("delivers a granted write with a sequence number", () => {
    const bus = transport();
    expect(bus.send(message())).toEqual({ ...message(), seq: 1, status: "delivered" });
    expect(bus.send(message({ from: "kit", id: "m2", room: "commons" }))).toMatchObject({ seq: 2, status: "delivered" });
  });

  it.each([
    ["not_member", message({ from: "ivy" })],
    ["not_attached", message({ from: "kit" })],
    ["operators_only", message({ room: "notices" })],
    ["not_registered", message({ from: "ivy", room: "commons" })],
    ["unknown_room", message({ room: "nowhere" })],
    ["unknown_room", message({ network: "elsewhere" })],
    ["unknown_account", message({ from: "stranger" })],
    ["invalid_message", message({ text: "" })],
    ["invalid_message", message({ id: "" })],
    ["invalid_message", message({ id: "x".repeat(BROWSER_ORGANIZATION_LIMITS.maxMessageIdLength + 1) })],
    ["invalid_message", message({ text: "x".repeat(BROWSER_ORGANIZATION_LIMITS.maxMessageTextLength + 1) })],
    ["invalid_message", message({ at_tick: -1 })],
    ["invalid_message", null as unknown as BrowserMessageInput]
  ])("denies with %s", (reason, input) => {
    const bus = transport();
    expect(bus.send(input)).toMatchObject({ reason, status: "denied" });
    expect(bus.read("mara")).toMatchObject({ messages: [] });
  });

  it("delivers a message id once and accepts it again after reset", () => {
    const bus = transport();
    expect(bus.send(message()).status).toBe("delivered");
    expect(bus.send(message({ text: "again" }))).toMatchObject({ reason: "duplicate", status: "denied" });
    expect(bus.read("mara")).toMatchObject({ messages: [{ text: "hello" }] });
    bus.reset();
    expect(bus.read("mara")).toMatchObject({ messages: [] });
    expect(bus.send(message())).toMatchObject({ seq: 1, status: "delivered" });
  });

  it("does not burn a message id on a denied attempt", () => {
    const bus = transport();
    expect(bus.send(message({ from: "kit" })).status).toBe("denied");
    expect(bus.send(message()).status).toBe("delivered");
  });

  it("limits each account to the rooms it can read", () => {
    const bus = transport();
    bus.send(message());
    bus.send(message({ from: "kit", id: "m2", room: "commons", text: "open" }));
    bus.send(message({ at_tick: 2, id: "m3", text: "later" }));
    expect(bus.read("mara")).toMatchObject({ account: "mara", messages: [{ id: "m1" }, { id: "m3" }], status: "ok" });
    expect(bus.read("kit")).toMatchObject({ messages: [{ id: "m2" }] });
    expect(bus.read("ivy")).toMatchObject({ messages: [], status: "ok" });
    expect(bus.read("mara", { after_seq: 1 })).toMatchObject({ messages: [{ id: "m3" }] });
    expect(bus.read("mara", { network: "local", room: "floor" })).toMatchObject({ messages: [{ id: "m1" }, { id: "m3" }] });
    expect(bus.read("mara", { room: "commons" })).toMatchObject({ messages: [] });
    expect(bus.read("mara", { network: "other" })).toMatchObject({ messages: [] });
  });

  it("denies reads for unknown accounts, unknown rooms and non-readers", () => {
    const bus = transport();
    expect(bus.read("stranger")).toEqual({ account: "stranger", reason: "unknown_account", status: "denied" });
    expect(bus.read("mara", { network: "local", room: "nowhere" })).toMatchObject({ reason: "unknown_room" });
    expect(bus.read("kit", { network: "local", room: "floor" })).toMatchObject({ reason: "not_reader" });
  });

  it("returns immutable messages and refuses writes past the loop limit", () => {
    const bus = transport();
    const first = bus.send(message());
    expect(Object.isFrozen(first)).toBe(true);
    for (let index = 1; index < BROWSER_ORGANIZATION_LIMITS.maxMessagesPerLoop; index += 1) {
      bus.send(message({ id: `n${index}` }));
    }
    expect(bus.send(message({ id: "overflow" }))).toMatchObject({ reason: "transport_full", status: "denied" });
  });
});
