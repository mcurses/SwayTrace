/**
 * Probe E49 — shadow masks darken MONOTONICALLY: overlapping caster
 * silhouettes must never produce a lighter pixel than either caster alone.
 *
 * PRINCIPLE + not-vacuous control, on a real browser canvas, independent of
 * scene geometry:
 *
 *   Two overlapping squares of OPPOSITE winding.
 *     - per-caster source-over fills (the ShadowMask contract) → the overlap
 *       stays fully black (monotonic). PASS condition.
 *     - one batched nonzero fill of both (the legacy bug) → the overlap is a
 *       HOLE (transparent). This is the EXACT "negative shadow" mechanism the
 *       receiver pass hit when it batched blob + chunk silhouettes into one
 *       nonzero fill; we assert it holes so the monotonic check is NOT vacuous.
 *
 * This reproduces and locks the mechanism deterministically. The receiver pass
 * (ShadowRenderer.drawShadowsForReceiver) now fills every blob and chunk as its
 * own source-over caster (ShadowMask), so it inherits this guarantee — see the
 * ShadowMask unit test for the "one source-over fill per caster" contract. An
 * end-to-end prop-on-bridge scene assertion was attempted but full-composite
 * screen sampling is confounded by the prop's own body + lamps + road-clipping
 * (see E49 NOTES); the live visual check is a user gameplay item.
 */

export async function run({ page }) {
    const r = await page.evaluate(() => {
        const W = 200, H = 200;
        const make = () => {
            const c = document.createElement('canvas');
            c.width = W; c.height = H;
            return c;
        };

        // Caster A and caster B, drawn in OPPOSITE vertex order → opposite
        // winding. They overlap in roughly (60,60)-(100,100).
        const A = [[20, 20], [100, 20], [100, 100], [20, 100]];
        const Brev = [[60, 140], [140, 140], [140, 60], [60, 60]];
        const trace = (ctx2, pts) => {
            ctx2.moveTo(pts[0][0], pts[0][1]);
            for (let i = 1; i < pts.length; i++) ctx2.lineTo(pts[i][0], pts[i][1]);
            ctx2.closePath();
        };
        const alphaAt = (ctx2, x, y) => ctx2.getImageData(x, y, 1, 1).data[3];

        // --- Strategy 1: per-caster source-over (ShadowMask contract) ---
        const c1 = make();
        const x1 = c1.getContext('2d', { willReadFrequently: true });
        x1.clearRect(0, 0, W, H);
        x1.globalCompositeOperation = 'source-over';
        x1.fillStyle = '#000';
        const pa = new Path2D(); trace(pa, A); x1.fill(pa);          // caster A, own fill
        const pb = new Path2D(); trace(pb, Brev); x1.fill(pb);       // caster B, own fill
        const perCaster = {
            overlap: alphaAt(x1, 80, 80),
            aOnly: alphaAt(x1, 40, 40),
            bOnly: alphaAt(x1, 120, 120),
        };

        // --- Strategy 2 (control): one batched nonzero fill ---
        const c2 = make();
        const x2 = c2.getContext('2d', { willReadFrequently: true });
        x2.clearRect(0, 0, W, H);
        x2.globalCompositeOperation = 'source-over';
        x2.fillStyle = '#000';
        const batched = new Path2D();
        trace(batched, A); trace(batched, Brev);
        x2.fill(batched);                                            // default = nonzero
        const batchedFill = {
            overlap: alphaAt(x2, 80, 80),
            aOnly: alphaAt(x2, 40, 40),
            bOnly: alphaAt(x2, 120, 120),
        };

        return { perCaster, batchedFill };
    });

    const fails = [];
    // Monotonic: per-caster overlap is at least as dark as either caster alone.
    if (r.perCaster.overlap < Math.max(r.perCaster.aOnly, r.perCaster.bOnly)) {
        fails.push(`per-caster overlap α=${r.perCaster.overlap} is LIGHTER than max(aOnly=${r.perCaster.aOnly}, bOnly=${r.perCaster.bOnly}) — not monotonic`);
    }
    if (r.perCaster.overlap < 250) {
        fails.push(`per-caster overlap not fully dark (α=${r.perCaster.overlap}, expected ~255)`);
    }
    // Not-vacuous control: the legacy batched nonzero fill DOES hole at the
    // opposite-winding overlap. If this ever stops holing, the monotonic check
    // above proves nothing.
    if (r.batchedFill.overlap > 5) {
        fails.push(`control vacuous: batched nonzero fill did NOT hole (overlap α=${r.batchedFill.overlap}); the winding-cancel mechanism this epic fixes was not reproduced`);
    }

    const pass = fails.length === 0;
    return {
        pass,
        message: pass
            ? `monotonic: per-caster overlap α=${r.perCaster.overlap} (dark); control batched-nonzero overlap α=${r.batchedFill.overlap} (hole, as expected)`
            : fails.join(' | '),
    };
}
