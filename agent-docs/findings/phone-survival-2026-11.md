# Surviving on a phone: desktop numbers and the iPhone procedure (2026-11-17)

What epic 62 changed, measured on this Mac, and how to measure the same things on a real iPhone.
**No phone has run this yet.** Everything below the first table is a procedure, not a result.

## Desktop, before and after

Measured with the browser probe `43-phone-survival` (`node scripts/visual-probe.mjs 43-phone-survival`,
Chrome, 1600x900 window) on the state before the rendering stories (`19c4a1c`) and after them.
Two tracks: the figure-eight (`custom_qceju9r0v`) and a large user track (`custom_agmsieqs7`).

| What | Before | After |
|---|---|---|
| Times the big road canvases are built in one track load | 2 (3 at the first load after start) | 1 |
| Road canvas memory allocated during one load, figure-eight | 184.8 MB (2 x 92.4) | 92.4 MB |
| Road canvas memory allocated during one load, large track | 360.6 MB (2 x 180.3) | 180.3 MB |
| Previous track's road canvases when a new track loads | left for the browser to collect | emptied before the new ones are built |
| Graphics (WebGL) contexts created by the lighting bake per load | 2 (one of them full-map size, never drawn into) | 1, at bake size |
| Of those, still alive after the load | 2 | 0 |
| Lighting bake time | not reported | 6 to 7 ms (reported per pass) |
| Canvas memory at rest, figure-eight / large track | 150.7 MB / 241.5 MB | same |
| Canvases created per frame with a ramp and skid marks on screen | 2 | 0 |
| Time to draw one frame, CPU side, ramp on screen (median / 95th percentile) | 0.3 ms / 1.2 to 5.6 ms | 0.3 to 0.4 ms / 4.1 to 5.6 ms |
| Track load time, figure-eight / large track | 23 ms / 60 to 77 ms | 21 to 26 ms / 55 to 61 ms |

How to read it:

- The gain is in **peaks while a track loads** and in **graphics contexts**, the two things iOS punishes.
  Memory at rest and frame time on a desktop did not change, and were not expected to: this Mac draws a
  frame in under half a millisecond either way. The frame-time and load-time rows are within run-to-run
  noise.
- The "allocated during one load" rows are computed (measured build count times measured canvas size), not
  read from a memory profiler.
- Road and lighting pixels are identical before and after (per-canvas hashes compared by the probe).
- Wall collision now looks only at walls near the car. It returns exactly the same hit as before (about
  60,000 spots on seven tracks, plus the recorded wall drives). Its speed was not timed.

New numbers that did not exist before (no "before" to compare):

- **Bytes sent to the GPU per frame.** With a ramp on screen at a 2400x1200 drawing size: 46.1 MB for the
  2D overlay layer (four full-screen uploads) and 11.5 MB for the shadow canvas, every frame. Road, lighting
  and skid-mark tiles: 0 once they are on the GPU. In a phone-sized window (390x844) on a simple track the
  shadow canvas is 1.3 MB per frame. If the phone shows the GPU compositor as slow, this is the first
  suspect.
- **Lost graphics contexts.** Each loss and restore of the compositor's context is now written to the debug
  log. The compositor used to give up for the whole session at the second loss; it now gives up only after
  five within ten seconds.

Also found on the way: after a track switch the player's own car could drop out of the game's player list
(its skid marks stopped being drawn). Fixed (`P143`).

## The iPhone run

Needs: the iPhone and this Mac on the same Wi-Fi, a USB cable, about 15 minutes. The whole setup was
rehearsed on this Mac with a phone-sized browser window; the Safari Web Inspector part was not.

### Once

1. iPhone: Settings > Apps > Safari > Advanced > **Web Inspector** on.
2. Mac Safari: Settings > Advanced > **Show features for web developers** on.

### Start the game for the phone

```bash
cd ~/code/SwayTrace
npm run build
NODE_ENV=production SWAYTRACE_DEBUG_LOG=1 SWAYTRACE_AUTH_SECRET=$(openssl rand -hex 32) \
  SWAYTRACE_DATA_DIR=/tmp/swaytrace-phone PORT=3055 npx ts-node server.ts
ipconfig getifaddr en0      # this Mac's address, e.g. 192.168.1.23
```

(Production mode makes the one server hand out the built game as well; the separate data folder keeps the
run away from the normal local databases.)

### On the iPhone

Open `http://<mac address>:3055/?debug=1&agent=1` in Safari. `debug=1` sends the measurements to the Mac;
`agent=1` loads the test tools so memory can be read from the console.

Then, with the phone plugged in:

1. Drive two laps on the first track, with drifting (skid marks).
2. Menu: switch to another track, ideally one with a bridge or ramp. Drive a lap. Switch back. Do this
   three times; track switches are where the memory peaks are.
3. Lock the phone for ten seconds, unlock, keep driving. Then switch to another app and back.
4. Note by hand anything that looks wrong: black road, missing lighting, a freeze, a page reload
   ("A problem repeatedly occurred" means iOS killed the page for memory).

### While it runs, in Mac Safari (Develop > your iPhone > the page)

- **Timelines** tab: record during step 2 with **Memory** and **Frames** (or CPU) ticked. Wanted: the
  highest memory figure and what it is split into (Page, Layers, JavaScript), and whether frames stay near
  16.7 ms.
- **Console**: `__SWAYTRACE_AGENT__.dumpCanvasMemory().totalMB` after a load gives the canvas total in MB.
- Any message containing "context lost" or "Total canvas memory use exceeds the maximum limit" matters.

### Afterwards, on the Mac

```bash
node scripts/phone-run-summary.mjs
```

It reads the newest file in `logs/live-debug/` and prints, per track load, the canvas memory and the
lighting bake time (or that the bake failed), the frame times, the bytes sent to the GPU per frame by kind,
and every lost and restored graphics context. Stop the server with Ctrl-C.

### What to bring back

The output of the summary script, the highest memory figure from Timelines, and the hand notes from step 4.
That decides what is built next:

| If the phone shows | Then |
|---|---|
| The page is killed or reloads on a track switch | cut canvas memory further (smaller road canvases, fewer lighting canvases) |
| Lighting bake above about 100 ms, or a visible freeze at load | spread the bake over several frames |
| Many MB per frame under `scratch` or `shadow` and slow frames | stop re-uploading the overlay and shadow canvases every frame |
| Skid-mark tiles (`trailTile`) uploading every frame | upload only the changed part of a tile |
| Graphics context lost, then restored and usable | nothing to do, the recovery works |
| Graphics context lost again and again | find what else holds contexts or memory at that moment |
| None of this, steady 60 frames | the phone is fine; no further rendering work needed for it |
