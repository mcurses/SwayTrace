import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ModeCoordinator } from '../ModeCoordinator';
import { Mode } from '../ModeManager';
import { Serializer } from '../../editor/Serializer';

describe('leaving the editor', () => {
    let exported: jest.Mock;
    let modeChanged: jest.Mock;
    let stored: Set<string>;
    let bundle: ReturnType<typeof Serializer.createEmptyBundle>;
    let leave: () => void;

    beforeEach(() => {
        exported = jest.fn();
        modeChanged = jest.fn();
        stored = new Set();
        bundle = Serializer.createEmptyBundle();
        const coordinator = new ModeCoordinator({
            canvas: { style: {} } as any,
            eventBus: { emit: jest.fn(), on: jest.fn() } as any,
            state: {} as any,
            editorConfig: {} as any,
            callbacks: { onEditorExport: exported as any, onModeChanged: modeChanged as any },
            isTrackStored: (id) => stored.has(id),
        });
        (coordinator as any).editorManager = {
            hide: () => {},
            isVisible: () => false,
            toBundleAndNormalize: () => ({ bundle, scaledMapSize: { width: 1, height: 1 } }),
            getFinishSpawn: () => null,
        };
        leave = () => (coordinator as any).enterPlayModeInternal();
    });

    it('does not save or load anything when the editor was opened and left empty', () => {
        leave();
        expect(exported).not.toHaveBeenCalled();
        expect(modeChanged).toHaveBeenCalledWith(Mode.Play);
    });

    it('exports a track that has a road', () => {
        bundle.centerPath = [{ id: 'n1' } as any, { id: 'n2' } as any];
        leave();
        expect(exported).toHaveBeenCalledTimes(1);
    });

    it('exports an empty track the creator made on purpose (already saved)', () => {
        stored.add(bundle.id);
        leave();
        expect(exported).toHaveBeenCalledTimes(1);
    });

    it('exports a track that only has decorations', () => {
        bundle.decorations = [{ id: 'd1' } as any];
        leave();
        expect(exported).toHaveBeenCalledTimes(1);
    });
});
