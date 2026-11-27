import { BROWSER_ORGANIZATION_LIMITS } from "./limits.js";
import { roomKey } from "./rooms.js";
import type {
  BrowserDeliveredMessage,
  BrowserMessageDenialReason,
  BrowserMessageInput,
  BrowserMessageResult,
  BrowserReadQuery,
  BrowserReadResult,
  BrowserRoom
} from "./types.js";

export interface BrowserRoomTransport {
  send(message: BrowserMessageInput): BrowserMessageResult;
  read(account: string, query?: BrowserReadQuery): BrowserReadResult;
  reset(): void;
}

const isWellFormed = (message: BrowserMessageInput): boolean =>
  typeof message === "object" && message !== null
  && typeof message.id === "string" && message.id.length > 0
  && message.id.length <= BROWSER_ORGANIZATION_LIMITS.maxMessageIdLength
  && typeof message.text === "string" && message.text.length > 0
  && message.text.length <= BROWSER_ORGANIZATION_LIMITS.maxMessageTextLength
  && typeof message.network === "string" && typeof message.room === "string" && typeof message.from === "string"
  && Number.isInteger(message.at_tick) && message.at_tick >= 0;

const writeDenial = (room: BrowserRoom, account: string): BrowserMessageDenialReason | undefined => {
  if (room.writers.includes(account)) return undefined;
  if (room.write_policy === "operators") return "operators_only";
  if (room.write_policy === "registered_agents") return "not_registered";
  return room.members.includes(account) ? "not_attached" : "not_member";
};

/**
 * An isolated in-memory room transport. It opens no socket and speaks no MCP:
 * messages live in this closure until `reset`. Writes are guarded by the
 * declared room grants and message ids are delivered at most once per loop.
 */
export const createRoomTransport = (
  rooms: readonly BrowserRoom[],
  accounts: readonly string[]
): BrowserRoomTransport => {
  const roomsByKey = new Map(rooms.map((room) => [roomKey(room.network, room.room), room]));
  let delivered: BrowserDeliveredMessage[] = [];
  let deliveredIds = new Set<string>();

  const send = (input: BrowserMessageInput): BrowserMessageResult => {
    const wellFormed = isWellFormed(input);
    const message: BrowserMessageInput = {
      at_tick: input?.at_tick, from: input?.from, id: input?.id,
      network: input?.network, room: input?.room, text: input?.text
    };
    const deny = (reason: BrowserMessageDenialReason): BrowserMessageResult =>
      Object.freeze({ ...message, reason, status: "denied" as const });
    if (!wellFormed) return deny("invalid_message");
    if (!accounts.includes(message.from)) return deny("unknown_account");
    const room = roomsByKey.get(roomKey(message.network, message.room));
    if (!room) return deny("unknown_room");
    const denial = writeDenial(room, message.from);
    if (denial) return deny(denial);
    if (deliveredIds.has(message.id)) return deny("duplicate");
    if (delivered.length >= BROWSER_ORGANIZATION_LIMITS.maxMessagesPerLoop) return deny("transport_full");
    const accepted = Object.freeze({ ...message, seq: delivered.length + 1, status: "delivered" as const });
    deliveredIds.add(message.id);
    delivered.push(accepted);
    return accepted;
  };

  const read = (account: string, query: BrowserReadQuery = {}): BrowserReadResult => {
    if (!accounts.includes(account)) return { account, reason: "unknown_account", status: "denied" };
    if (query.network !== undefined && query.room !== undefined) {
      const room = roomsByKey.get(roomKey(query.network, query.room));
      if (!room) return { account, reason: "unknown_room", status: "denied" };
      if (!room.readers.includes(account)) return { account, reason: "not_reader", status: "denied" };
    }
    const afterSeq = query.after_seq ?? 0;
    const messages = delivered.filter((message) =>
      message.seq > afterSeq
      && (query.network === undefined || message.network === query.network)
      && (query.room === undefined || message.room === query.room)
      && (roomsByKey.get(roomKey(message.network, message.room)) as BrowserRoom).readers.includes(account));
    return { account, messages, status: "ok" };
  };

  const reset = (): void => {
    delivered = [];
    deliveredIds = new Set<string>();
  };

  return { read, reset, send };
};
