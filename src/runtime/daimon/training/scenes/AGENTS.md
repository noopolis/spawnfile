# Daimon scene agents

`nativeSceneAgents.ts` implements the training core's `SceneAgentPort` with
Daimon's native one-agent host (`daimon-runtime native-agent --config`). Each
scene agent is its own process with its own workspace and runtime home, so every
turn lands in Daimon's native traces: raw training capture, turn trace and, for
world-bound wakes, the world trajectory.

- The host is spawned as a process; Spawnfile never imports Daimon.
- The endpoint key stays in the named environment variable; configs never hold it.
- After each wake the adapter reads the trace files Daimon wrote for that wake id:
  schema ids, the turn id, usage summed from the raw capture, and a provider
  error that Daimon's turn trace reports as completed.
- A world-bound agent switches its one runtime home between two host
  configurations, never running both: with the fixed world verbs
  (`worldTools: "verbs"`) for scene turns and
  without for seeds and dreams, since Daimon replaces the text of a
  world-capable wake that has no world nudge.
- `memories` reads the agent's Mneme ledger as data for the memory check.

Scene runs are offline training trials, never a deployed organization.
