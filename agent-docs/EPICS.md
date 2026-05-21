# Epics — SwayTrace

Refactor backlog seeded from `findings/audit-2026-05.md`.

## Epic Backlog

| # | Epic | Priority | Status | Prerequisites |
|---|------|----------|--------|---------------|
| 00 | [ai-split-out](epics/00_ai-split-out/STORIES.md) | High | ✅ Complete | — |
| 01 | [cleanup-and-gates](epics/01_cleanup-and-gates/STORIES.md) | High | ✅ Complete | 00 |
| 02 | [extract-network-controller](epics/02_extract-network-controller/STORIES.md) | High | ✅ Complete | 01 |
| 03 | [state-unification](epics/03_state-unification/STORIES.md) | High | ✅ Complete | 02 |
| 04 | [server-authoritative](epics/04_server-authoritative/STORIES.md) | Low | ⏸ Deferred (2026-05-21) | 03 |
| 05 | [track-sharing](epics/05_track-sharing/STORIES.md) | Medium | ✅ Complete | 03 |
| 06 | [full-strict](epics/06_full-strict/STORIES.md) | Low | Not Started | 01 |
| 07 | [layered-tracks](epics/07_layered-tracks/STORIES.md) | Medium | 🟡 In Progress (4/7 stories — runtime shipped; editor + deep parallax pending in 7.5–7.7) | 05 |
