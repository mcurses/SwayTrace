import { describe, it } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { chunkByLayer } from '../../../editor/LayerChunker';
import { EditorPath } from '../../../editor/EditorPath';
import { BezierNode } from '../../../editor/EditorState';
const EDITOR_TO_WORLD_SCALE = 12;
const NEW_TRACK_1337 = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../scripts/probes/fixtures/newtrack1337.json'), 'utf-8'));

describe('diag', () => {
    it('layer-1 chunk on NT1337', () => {
        const bundle = NEW_TRACK_1337;
        const centerPath = bundle.centerPath as BezierNode[];
        const editorPath = new EditorPath();
        editorPath.setNodes(centerPath);
        const editorSamples = editorPath.resampleWithParams(bundle.resampleN);
        const widthSeries = editorSamples.map((_: any, i: number) => bundle.widthProfile[i] ?? 1);
        const { extraRegions, autoTransitions } = chunkByLayer({
            centerPath, samples: editorSamples,
            defaultWidth: bundle.defaultWidth, widthProfile: widthSeries,
            seamOverrides: [], nodeArcLengthFractions: editorPath.getNodeArcLengthFractions(),
        });
        const node7 = centerPath[7];
        console.log('NODE 7 editor:', node7.x, node7.y, 'world:', node7.x * EDITOR_TO_WORLD_SCALE, node7.y * EDITOR_TO_WORLD_SCALE, 'layer:', node7.layer);
        for (const r of extraRegions) {
            const ring = r.boundaries[0];
            let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity;
            for (const p of ring) {
                if (p[0]<minX) minX=p[0]; if (p[0]>maxX) maxX=p[0];
                if (p[1]<minY) minY=p[1]; if (p[1]>maxY) maxY=p[1];
            }
            console.log(`L=${r.layer} verts=${ring.length} bbox=(${minX.toFixed(0)}..${maxX.toFixed(0)}, ${minY.toFixed(0)}..${maxY.toFixed(0)}) WORLDbbox=(${(minX*EDITOR_TO_WORLD_SCALE).toFixed(0)}..${(maxX*EDITOR_TO_WORLD_SCALE).toFixed(0)}, ${(minY*EDITOR_TO_WORLD_SCALE).toFixed(0)}..${(maxY*EDITOR_TO_WORLD_SCALE).toFixed(0)})`);
        }
        console.log('autoTransitions:', autoTransitions.length);
    });
});
