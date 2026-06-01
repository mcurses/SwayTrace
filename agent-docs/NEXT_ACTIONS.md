# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E29: multiplayer-gameplay-loop — 2026-05-31

- [ ] User gameplay verification (two-browser multiplayer): open two browser tabs (or two browsers if same machine), load the same track URL in both, drive one car and confirm the other player sees your car move + car type correct + car sprite correct. Switch one tab to a different track URL and confirm the car vanishes from the other tab. Finish a lap and confirm the opponent sees the toast.
- [ ] Smoke test the leaderboard: load a track, set a best lap, reload the page, confirm the leaderboard panel populates + shows your name + time. Wait 30s, load a second browser tab, finish a lap there, and confirm the first tab's leaderboard refreshes to include the new entry.
- [ ] Monitor boost ring visibility on remotes: drive a car in one tab, have an opponent pick up a boost collectible in another tab. Confirm the opponent's car shows the blue boost ring on the first tab (visual confirmation, not probe-based).
- [ ] Decide scope for E30: either (A) server-authoritative lap validation + anti-cheat (E04 follow-up, bigger), (B) disconnect toast + trail cleanup UX refinement (small polish), (C) cross-session leaderboard aggregation (useful but optional), or (D) different feature entirely (editor, gameplay mechanic, perf gate).
