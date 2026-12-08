# Runtime Support Guide

Registry-free runtime pieces that adapter-owned code imports through a module index.

## Structure

```text
src/runtime/support/
└── index.ts   # Run id helper, install root, training option and host types, usage row type
```

## Rules

- Re-export only modules that load no adapter, directly or through a barrel. `npm run check:deps` fails otherwise.
- Adapter training code imports these instead of `src/runtime/index.ts`, which re-exports the registry.
