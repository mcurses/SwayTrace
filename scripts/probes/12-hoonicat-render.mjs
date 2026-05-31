/**
 * Verification probe — hoonicat car type loads + sprite renders.
 * Selects hoonicat via Game.setCarType, parks the car at origin,
 * dumps the composite. Pass if the car uses the sprite render path.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export async function run({ page, outDir }) {
    const subdir = path.join(outDir, 'hoonicat-render');
    await mkdir(subdir, { recursive: true });

    const result = await page.evaluate(async () => {
        const a = window.__SWAYTRACE_AGENT__;
        const g = a.game;
        // Wait for cars.json load if needed (the menu sets default,
        // but enterPlayMode + first render should have triggered it).
        for (let i = 0; i < 10; i++) a.renderOnce();
        g.setCarType('hoonicat');
        // PlayerManager swaps via session:carChanged event next tick.
        await new Promise(r => setTimeout(r, 50));
        for (let i = 0; i < 10; i++) a.renderOnce();
        const lp = g.playerManager?.getLocalPlayer?.();
        a.setLocalCarPose(0, 0, 0, 0, 0, 0);
        a.setCameraTarget(0, 0);
        a.setTimeOfDay(0.5);
        for (let i = 0; i < 30; i++) a.renderOnce();
        const shot = a.dumpComposite();
        const ct = lp?.car?.carType;
        return {
            shot,
            carName: ct?.name ?? null,
            hasSprite: typeof ct?.sprite === 'string',
            sprite: ct?.sprite ?? null,
            dims: ct?.dimensions ?? null,
        };
    });

    if (result.shot) {
        const b64 = result.shot.replace(/^data:image\/png;base64,/, '');
        await writeFile(path.join(subdir, 'hoonicat.png'), Buffer.from(b64, 'base64'));
    }
    const ok = result.carName === 'hoonicat' && result.hasSprite;
    return {
        pass: ok,
        message: ok
            ? `hoonicat active, sprite=${result.sprite}, dims=${JSON.stringify(result.dims)}`
            : `FAIL carName=${result.carName} hasSprite=${result.hasSprite}`,
    };
}
