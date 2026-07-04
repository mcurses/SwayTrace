# E55 — Notes

## Why

User decision 2026-07-04: "Host locks car per room" over balancing. Small epic, but must land
before strangers set leaderboard records — a 2.33× faster car makes mixed records meaningless.

## Key design points

- Enforcement is client-side + server-recorded (consistent with the relayed authority model);
  the server records what car a lap CLAIMS, the room policy makes honest clients uniform.
- Ghost/own-best stays car-agnostic on purpose — racing your own hoonicat ghost with the
  default car is a feature (user's "best lap not tied to car" gripe is about PUBLIC fairness,
  not the private ghost).
- Depends on E54.1 (`carPolicy` field) and E53 (standings/results surfaces).
