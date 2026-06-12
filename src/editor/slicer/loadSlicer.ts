/**
 * E45.2 — lazy entry point for the model slicer.
 *
 * The dynamic import is the code-splitting seam: three.js + the GL
 * backend live in the async "model-slicer" chunk and load on first
 * use (opening the import dialog), never in the game bundle.
 */
import { ModelSlicer } from './ModelSlicer';

export async function createModelSlicer(resolution?: number): Promise<ModelSlicer> {
    const { createThreeBackend } = await import(/* webpackChunkName: "model-slicer" */ './threeBackend');
    return new ModelSlicer(createThreeBackend(resolution));
}
