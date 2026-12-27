---
title: Browser Organizations
description: Resolve an exported Spawnfile organization in the browser and run scripted, model-free agent decisions against in-memory rooms.
---

`spawnfile/browser` resolves an exported Spawnfile tree inside a web page and runs a small, deterministic rehearsal of it. It reads only the text you pass in. It opens no socket, speaks no MCP, starts no container and calls no model.

Use it to preview who is in an organization, which rooms each agent can write to, which memory banks it can reach, and what a set of authored decisions would do. Use `spawnfile compile` and `spawnfile up` for the real thing.

## Quick example

```ts
import { createBrowserOrganization } from "spawnfile/browser";

const organization = createBrowserOrganization(files, { seed: "evening-edition" });

organization.agentIds;             // ["ivy", "kit", "mara"]
const { actions, messages } = organization.step(0);
```

`files` is a map from root-relative path to file text. The root manifest is the entry named `Spawnfile`:

```ts
const files = {
  "Spawnfile": "...",
  "teams/desk/Spawnfile": "...",
  "teams/desk/teams/press/Spawnfile": "...",
  "agents/mara/Spawnfile": "...",
  "agents/kit/Spawnfile": "...",
  "browser-agents.json": "..."
};
```

Other files in the map (documents, a `Simfile`, anything else) are ignored.

## What gets resolved

The resolver walks `members[*].ref` from the root team with the same manifest schema the compiler uses.

- **Teams** nest to any shape the limits allow. A team that is reached twice is resolved once.
- **Agents** are keyed by their manifest directory. An agent that several teams reference, for example `../../agents/kit` from two nested teams, is one agent with several memberships.
- **Agent ids** are the member slot ids, which are also the Moltnet member ids. An agent must fill the same slot id in every team that references it.
- **Representatives** follow the [team rules](/guides/teams/): declared `external`, else the hierarchical `lead`, else every swarm member, resolved recursively through nested teams.
- **Rooms** come from `networks[*].rooms`. A direct agent member is bound to a room only when its own `surfaces.moltnet` names that room. A child team listed in a parent room binds its representatives, with `wake: mentions` unless they declare otherwise.
- **Writers** follow the room `write_policy`. `members` (the default) admits bound members. `registered_agents` admits every agent attached to that network. `operators` admits no agent.
- **Memory banks** come from agent and team `memory`. An agent bank belongs to that agent. A team bank reaches the team's direct members, or only the slots in `access.members`. A child-team slot reaches that team's representatives, never its other members.
- **Runtime and tool grants** keep each agent's declared `runtime` and `execution` blocks, and resolve MCP servers through team `shared.environment.mcp_servers` with the compiler's inheritance rules.

These inputs are refused with an error:

- a `ref` that is absolute, uses backslashes, or climbs out of the exported tree
- a `ref` whose target has no `Spawnfile` in the map
- a cycle of team refs
- two different agents under one member id, or one agent under two member ids
- a `surfaces.moltnet` attachment that does not fit every team the agent directly joins
- a memory bank whose `access.members` names an unknown slot
- a network with no server-bearing declaration, or one room declared with conflicting policies

## API

```ts
createBrowserOrganization(
  files: Record<string, string>,
  options: { seed: string; root?: string }
): BrowserOrganization
```

The optional `root` selects a team directory inside the supplied file map. Member references still resolve relative to their declaring team.

| Member | Purpose |
| --- | --- |
| `agentIds` | Every agent id, in byte order. |
| `step(tick, publicVariables?)` | Evaluates scheduled decisions. Returns `{ actions, messages, wakes }`. |  
| `resolve(decisionId, actions, atTick)` | Answers one pending mind wake with `set`, `say` or `wait` actions. |
| `send(message)` | Sends one message as an agent account through the same room grants. |
| `read(account, query?)` | Returns the delivered messages that account can see. |
| `reset()` | Clears messages and message ids so a new loop starts clean. |
| `canAccessMemory(agentId, bankRef)` | Returns whether the agent may read or write that memory bank. |
| `inspect()` | Returns the resolved teams, agents, rooms, memory banks, policy summary and limits. |

`step` is a pure function of the files, the seed and the tick as far as `actions` go. Calling it twice for one tick returns the same actions. Messages are different: a message id is delivered once per loop, so a replayed tick reports `duplicate` until you call `reset()`.

### Memory access

`inspect().memoryBanks` lists each bank's `ref`, `id`, `ownerKind`, `ownerId`, `scope`, `members` and `persistenceMode`. Each agent's `memoryBanks` lists the refs it can reach. Store kinds, paths, volume names and secret names are left out.

```ts
organization.canAccessMemory("luna-shadow", "luna-private"); // true
organization.canAccessMemory("selene", "luna-private");      // false
```

A bank id is unique only within its owner. `ref` is the plain id when one bank in the organization uses it, and `<ownerKind>:<ownerId>/<id>` when several do, for example `team:teams/luna/life`. Unknown agents, unknown refs and ambiguous plain ids are denied. The organization stores no memory itself: a host that does must call `canAccessMemory` before each read or write.

### Actions

`actions` holds Simfile `world.act` contracts. They are returned, never applied. Pass them to Simfile, which validates and applies them:

```json
{
  "at_tick": 2,
  "act_id": "browser-agent:kit-prints",
  "action": "variable:set",
  "variable": "printed",
  "value": 1,
  "actor": "kit",
  "principal_id": "agent:kit"
}
```

`actor` is the agent id. Simfile accepts the act only when the target variable names that same id under `fed_by`. `principal_id` is the agent principal `agent:<agent id>`. `act_id` is `browser-agent:<decision id>`, so it is stable across runs and unique within one.

### Messages

Each `say` decision and each `send` call returns one result:

```ts
{ status: "delivered", seq, id, network, room, from, text, at_tick }
{ status: "denied", reason, id, network, room, from, text, at_tick }
```

Denial reasons are `not_member`, `not_attached` (a room member with no binding), `operators_only`, `not_registered`, `unknown_room`, `unknown_account`, `duplicate`, `invalid_message` and `transport_full`.

`read(account)` returns only messages from rooms that account is bound to. Asking for one room the account cannot read returns `{ status: "denied", reason: "not_reader" }`. Use it to check what each agent would have seen.

## Decisions: `browser-agents.json`

Agent behavior comes from an optional root file. Scripted and weighted decisions need no model. A decision with `"type": "mind"` asks the host instead of choosing. `step` lists it under `wakes` and refuses to leave that tick until `resolve`. The host's answer uses the same `set`, `say` and `wait` actions.

```json
{
  "version": 1,
  "decisions": [
    {
      "id": "kit-prints",
      "agent": "kit",
      "tick": 2,
      "choices": [
        { "weight": 3, "action": { "type": "set", "variable": "printed", "value": 1 } },
        { "weight": 1, "action": { "type": "say", "network": "local", "room": "floor", "text": "Running late." } },
        { "weight": 0, "action": { "type": "wait" } }
      ]
    }
  ]
}
```

- A decision with exactly one positive weight is a script. It always takes that choice and draws nothing.
- A decision with several positive weights draws once. The draw depends only on the seed and the decision `id`, so adding, removing or reordering other decisions never changes it.
- The same files and seed always give the same run. A different seed changes only weighted decisions.
- Decisions that share a tick run in document order.
- `set` needs a Simfile identifier for `variable`, a finite `value`, and an agent id that is itself a valid `fed_by` identifier (lowercase letters, digits, single dashes or underscores, starting with a letter).
- A `say` to an unknown room or without a grant is not a load error. It becomes a denied message at that tick.

Without the file the organization still resolves, and `step` returns empty results.

Native deployment keeps its existing per-organization compile limit. A browser society can model several such units in one in-memory roster.

A decision can wait for a reading such as `"when": {"variable":"weather_rain","above":0.4}`. Pass the last completed public world readings to `step(tick, publicVariables)`. An absent reading skips the decision. A decision with `"when": {"message":{"network":"local","room":"floor","from":"mara"}}` runs only if its agent can read a matching message from an earlier tick.

## Limits

`BROWSER_ORGANIZATION_LIMITS` is exported and also returned by `inspect()`. Inputs past a limit are refused.

| Limit | Value |
| --- | --- |
| Agents in a browser society | 512 |
| Team nesting levels | 8 |
| Files in the map | 4096 |
| Decisions | 10,000 |
| Choices per decision | 32 |
| Decision id length | 96 |
| Message id length | 128 |
| Message text length | 4000 |
| Delivered messages per loop | 10,000 |

Not supported in the browser:

- a root manifest of `kind: agent`
- `external_participants`
- subagents (they are not resolved or listed)
- direct messages and room federation (paired remote members are listed as `external_members` and cannot act)
- runtime registry and adapter checks (the declared runtime name is preserved, not validated)
- document, skill and resource file checks
- `${VAR}` substitution

## Credentials

Inspection output is meant to be shown in a page. Tool grants carry only the server name, transport and tool allowlist. Commands, URLs, `env` values, `auth` blocks, network server blocks and tokens are never returned. Preserved `runtime` and `execution` blocks have token-shaped text masked, along with any string under a key that looks like a credential. Still, keep real secrets out of exported files: Spawnfile manifests are designed to name secrets, not hold them.
