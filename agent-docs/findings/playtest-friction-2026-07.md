# Playtest journey — friction log (E58.1)

Recorded 2026-07-07 while building probe 39 (the golden-path journey,
driven through the real UI end-to-end): land → drive → Garage (pick
car) → Tracks (load) → Play (host) → race → invite/join. Drive-ready
in ~820 ms from page load; full journey 6/6 green.

Severity: HIGH = fix before the forum post · MED = fix soon · LOW =
polish / note for later.

## HIGH — fixed in E58.1

- **Hosting took a room name.** The old Host button was disabled until
  you typed a name — a needless gate on the single most common action.
  FIXED: empty name → "Race room"; the field is now optional and the
  button always enabled. (Probe J4 clicks Host with no name.)

- **A lap at a phase boundary could be lost.** The 250 ms race tick
  could flip countdown→racing / racing→results a beat before a lap
  finish was processed, and the machine rejected it. FIXED: the lap
  handler ticks the machine to the current time BEFORE recording, so a
  finish stamped inside the window always counts. (Probe J5.)

## MED — noted, not blocking

- **Thumbnail card grid churns on open.** The Tracks tab's thumbnail
  cards re-render as each thumbnail generates, so cards visibly reflow
  for ~1 s and a click landing mid-reflow is lost. Not a blocker (they
  settle), but it makes the grid feel janky and made the probe flaky
  until it polled for settle. Candidate: generate thumbnails once and
  freeze layout (reserve card height so only the image swaps in).

- **Loading a track closes the whole menu.** Correct for "load & go",
  but if you're browsing several tracks you must reopen the menu after
  each load. Candidate: keep the menu open on Load, close only on an
  explicit "Load & play".

- **Quick track switch is one step deeper than before.** Was a gear
  dropdown; now menu → Tracks → select → Load. One coherent place, but
  one more step for the frequent case. Flagged for the user's E57 UI
  review — a "recent tracks" shortcut on the Play tab could restore
  one-click switching. (Carried into the E57 review item.)

## LOW — polish

- The RoomBadge / hamburger corner control and the menu's own close (X)
  are the only always-visible entry points; a first-timer relies on the
  "press Esc for menu" hint text. Works, but a more prominent menu
  button might read better to non-keyboard users on desktop. Defer.

## Not friction (verified good)

- Instant drive: car responds to input < 1 s after load, no splash. ✅
- `?room=` invite link: a fresh second browser lands in the room and
  sees the host without touching any UI. ✅
- Countdown → GO timing, standings, results overlay all render on time
  and consistently across the two clients (E53 probes + J5). ✅
