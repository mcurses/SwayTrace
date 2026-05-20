# Notes — Epic 01: cleanup-and-gates

## Story 1.5 risk

`strict: true` will likely surface a wave of errors. The Score.test.ts failures may be partially symptomatic of loose types elsewhere. If fallout is unmanageable in one pass, file follow-up stories rather than fudging with `any`.

## Story 1.4 — minimal ESLint config

Don't go overboard. Recommended preset + no enforced style (Prettier territory). The goal is to catch obvious bugs, not to start a style war.
