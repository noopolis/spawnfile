# Scenes

Social training scenes: a scene file declares a small society (cast, places,
schedule, secrets, minds, stakes); the harness runs its days as short episodes and
records every turn through an injected `SceneAgentPort`, so turns land in the
agent runtime's own trace formats. Nothing here names or imports a runtime.

- `language.ts` parses and cross-checks scene YAML.
- `world.ts` is the small world state: clock in seconds, positions,
  tiredness, held things, schedule, perception. It offers primitives, never verbs.
- `hearing.ts` is the hearing rule of the tools design: each listener's band
  (clear, partial, gist, nothing) is fixed when the words are spoken, from
  distance over reach (voice x quiet). Rooms use spots (1 m addressed, 4 m
  otherwise); an open boundary (`near`) adds 8 m; partial lines keep a seeded
  share of the words.
- `tools.ts` is the swappable tool layer (`SceneToolLayer`). `sceneVerbs`
  follows the Noopolis tools design: eight fixed verbs (read, say, go, leave,
  wait, use, hand, take) that never change turn to turn, plus the wake's fixed
  situation headings. Places never add verbs: their data bundles only shape what
  the verbs reach. Every act takes real time (speech at about 2.5 words a second,
  a make at its declared seconds) and moves the clock. A say reports who in the
  speaker's own place heard it, and how well. A stake choice is a note handed in person.
- `worldServer.ts` serves that world over the `/v1/world/<operation>` protocol a
  Simfile world serves, minting one decision token per wake (world nudge), so
  agents use their real world tools.
- `director.ts` renders the director's wake and parses its JSON cue. A cue can
  only pick someone present and can never add an event carrying a secret.
- `harness.ts` runs each day as five-minute episodes at the moments the
  schedule names (`episode:`). The director plans each episode's beat sheet
  (setup, complication, turn, button) up front, then cues turns; it moves cast
  only through real arrivals and departures. Between episodes the day runs
  offscreen. Seeded spontaneous and on-silence turns, councils, nightly dreams
  and the token budget stop. Records go out through `record` as `SceneRecord` rows.
- `grading.ts` holds deterministic checks (trace shape, word caps, secret
  tells, presence: never calling out to someone the world says is absent, world
  acts), the judge prompt (which also catches paraphrased secret leaks) and the keep rule.
- `replay.ts` replays a record with no model; `run.ts` runs, grades and
  replays one file into an output folder.

Scenes are offline training trials. They are never a deployed organization, a
Simfile run or live-world evidence; the director is an agent, never harness code.
