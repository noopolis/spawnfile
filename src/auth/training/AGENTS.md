# Training credential transactions

`writebackLock.ts` holds the same private SQLite lock for profile import and
runtime credential writeback. Keep the lock file at its existing durable
path so old and new writers serialize with each other.

`index.ts` also re-exports the profile store pieces adapter training code uses.
Adapter training code imports them here, not from `src/auth/index.ts`, whose
credential compatibility entries load every runtime adapter.
