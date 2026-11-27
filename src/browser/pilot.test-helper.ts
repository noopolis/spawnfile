/** A tiny Noopolis-shaped export: shared agents under `agents/`, nested teams under `teams/`. */
export const agentManifest = (name: string, extra = ""): string => [
  'spawnfile_version: "0.1"',
  "kind: agent",
  `name: ${name}`,
  "runtime: openclaw",
  "workspace:",
  "  docs:",
  "    system: AGENTS.md",
  extra
].join("\n");

export const pilotPolicy = (decisions: unknown[]): string => JSON.stringify({ decisions, version: 1 });

export const say = (room: string, text: string, weight = 1): unknown =>
  ({ action: { network: "local", room, text, type: "say" }, weight });

export const set = (variable: string, value: number, weight = 1): unknown =>
  ({ action: { type: "set", value, variable }, weight });

export const pilotFiles = (decisions: unknown[] = []): Record<string, string> => ({
  "Spawnfile": `
spawnfile_version: "0.1"
kind: team
name: pilot
mode: swarm
members:
  - id: mara
    ref: ./agents/mara
  - id: desk
    ref: ./teams/desk
networks:
  - id: local
    provider: moltnet
    server:
      mode: managed
      listen: { bind: 127.0.0.1, port: 8787 }
      store: { kind: memory }
      auth: { mode: none }
    rooms:
      - id: floor
        members: [mara, desk]
      - id: notices
        write_policy: operators
        members: [mara]
`,
  "teams/desk/Spawnfile": `
spawnfile_version: "0.1"
kind: team
name: desk
mode: hierarchical
lead: kit
members:
  - id: kit
    ref: ../../agents/kit
  - id: press
    ref: ./teams/press
`,
  "teams/desk/teams/press/Spawnfile": `
spawnfile_version: "0.1"
kind: team
name: press
mode: swarm
members:
  - id: kit
    ref: ../../../../agents/kit
  - id: ivy
    ref: ../../../../agents/ivy
`,
  "agents/mara/Spawnfile": agentManifest("mara", `
surfaces:
  moltnet:
    - network: local
      rooms:
        floor: { wake: all }
        notices: {}
`),
  "agents/kit/Spawnfile": agentManifest("kit"),
  "agents/ivy/Spawnfile": agentManifest("ivy"),
  "agents/mara/AGENTS.md": "# Mara\n",
  "Simfile": "simfile_version: \"0.1\"\n",
  ...(decisions.length > 0 ? { "browser-agents.json": pilotPolicy(decisions) } : {})
});
