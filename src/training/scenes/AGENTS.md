# Scenes

Social training scenes: a scene file declares a small society (cast, places,
schedule, secrets, minds, stakes); the harness runs its days turn by turn and
records every turn through an injected `SceneAgentPort`, so turns land in the
agent runtime's own trace formats. Nothing here names or imports a runtime.

- `language.ts` parses and cross-checks scene YAML.
- `world.ts` is the small world state: clock, positions, tiredness, held
  things, schedule, perception. It offers primitives, never verbs.
- `tools.ts` is the swappable tool layer (`SceneToolLayer`). `sceneVerbs`
  follows the Noopolis tools design draft: eight fixed verbs (read, say,
  go, leave, wait, use, hand, take) that never change turn to turn, plus the
  wake's fixed situation headings. Places never add verbs: their data bundles
  (room-with-rules, counter-service, machine, objects, vehicles with a stop)
  only shape what the verbs reach. Hearing has three bands: whisper, normal,
  shout (nearby places get gist only). A stake choice is a note handed in person.
- `worldServer.ts` serves that world over the `/v1/world/<operation>` protocol a
  Simfile world serves, minting one decision token per wake (world nudge), so
  agents use their real world tools.
- `director.ts` renders the director's wake and parses its JSON cue. A cue can
  only pick someone present and can never add an event carrying a secret.
- `harness.ts` runs the loop: seeded spontaneous and on-silence turns before
  the director is asked, inner councils for minds, nightly dream wakes, the
  token budget stop. Records go out through `record` as `SceneRecord` rows.
- `grading.ts` holds deterministic checks (trace shape, word caps, secrets,
  world acts), the judge prompt and the keep rule.
- `replay.ts` replays a record with no model; `run.ts` runs, grades and
  replays one file into an output folder.

Scenes are offline training trials. They are never a deployed organization, a
Simfile run or live-world evidence; the director is an agent, never harness code.
