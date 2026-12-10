# Training scenes

Three scene files for `spawnfile train <scene.yaml> --scene`. Each declares a
small society: cast, places with capability bundles, a schedule, secrets and,
for the office, a stake. A day is a series of five-minute episodes at the
moments the schedule marks with `episode:`, each a sitcom cold open (setup,
complication, turn, button) at real speaking pace. Every turn is a real Daimon
native agent turn.

| File | Setting | Days | Episodes | Notes |
|---|---|---|---|---|
| `brewed-awakening.yaml` | Café in the Berlin TV tower lobby | 1 | 6 | Port of the coffeehouse sitcom cast; staffed counter |
| `office-day.yaml` | Agency at NDSM, Amsterdam | 2 | 10 | Invented news, tiredness, blame-game stake handed to the manager |
| `covid-couple.yaml` | Flat in Almagro, Buenos Aires, 25 March 2020 | 1 | 6 | Jungian minds; real March 2020 news |

```sh
export SCENE_MODEL_KEY=...   # key of an OpenAI-compatible endpoint
spawnfile train examples/training/scenes/brewed-awakening.yaml --scene \
  --out .runtime/scenes/cafe --days 1 --seed 1 --max-tokens 3000000 \
  --model-endpoint https://proxy.example/v1 --scene-host daimon-runtime
```

Output: `record.jsonl`, `grades.json`, `kept.jsonl`, `summary.json` and one
runtime home per agent under `agents/` holding Daimon's own traces.
