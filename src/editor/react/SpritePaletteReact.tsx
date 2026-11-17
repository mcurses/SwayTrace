/**
 * E32.5 — React port of SpritePalette. Picker for decoration sprites.
 * Ported from vanilla DOM to Mantine components.
 */

import React, { useState } from 'react';
import { Paper, Stack, Button, ScrollArea, Tooltip } from '@mantine/core';
import { tokens } from '../../ui/theme';

export interface SpriteEntry {
    src: string;
    label: string;
    defaultScale: number;
}

export const SPRITE_MANIFEST: SpriteEntry[] = [
    { src: 'assets/decor/palm.svg', label: 'Palm', defaultScale: 1.0 },
    { src: 'assets/decor/parallax/chasm.svg', label: 'Chasm', defaultScale: 1.0 },
];

interface SpritePaletteReactProps {
    onPick: (entry: SpriteEntry | null) => void;
}

export function SpritePaletteReact({
    onPick,
}: SpritePaletteReactProps): React.ReactElement {
    const [picked, setPicked] = useState<SpriteEntry | null>(null);

    const handlePickSprite = (entry: SpriteEntry) => {
        const newPicked = picked?.src === entry.src ? null : entry;
        setPicked(newPicked);
        onPick(newPicked);
    };

    return (
        <Paper
            shadow="md"
            radius="md"
            p={6}
            withBorder
            style={{
                backgroundColor: tokens.panelBg,
                color: '#e0e0e0',
                fontSize: '10px',
                fontFamily: 'monospace',
                width: '96px',
                maxHeight: '55vh',
            }}
        >
            <ScrollArea>
                <Stack gap={4}>
                    <div style={{ fontWeight: 'bold', color: '#ffcf66', marginBottom: '2px' }}>
                        Sprites
                    </div>
                    {SPRITE_MANIFEST.map((entry) => {
                        const isPicked = picked?.src === entry.src;
                        return (
                            <Tooltip
                                key={entry.src}
                                label={`${entry.label} — click to pick (then click on canvas in Decor tool)`}
                            >
                                <Button
                                    onClick={() => handlePickSprite(entry)}
                                    style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        backgroundColor: 'rgba(40,40,40,0.8)',
                                        border: isPicked
                                            ? '2px solid #3478f6'
                                            : '1px solid rgba(255,255,255,0.2)',
                                        borderRadius: '3px',
                                        color: '#e0e0e0',
                                        padding: '4px',
                                        cursor: 'pointer',
                                        height: 'auto',
                                        width: '100%',
                                    }}
                                >
                                    <img
                                        src={entry.src}
                                        alt={entry.label}
                                        style={{
                                            width: '48px',
                                            height: '48px',
                                            objectFit: 'contain',
                                        }}
                                    />
                                    <span style={{ fontSize: '9px', marginTop: '2px' }}>
                                        {entry.label}
                                    </span>
                                </Button>
                            </Tooltip>
                        );
                    })}
                </Stack>
            </ScrollArea>
        </Paper>
    );
}

/**
 * Adapter that provides the interface EditorManager expects.
 * This bridges the imperative `.getPicked()` and `.setVisibility()`
 * calls to the React component state.
 */
export class SpritePaletteAdapter {
    private picked: SpriteEntry | null = null;
    private onPick: (entry: SpriteEntry | null) => void;
    private visible: boolean = true;

    constructor(onPick: (entry: SpriteEntry | null) => void) {
        this.onPick = onPick;
    }

    getPicked(): SpriteEntry | null {
        return this.picked;
    }

    setPicked(entry: SpriteEntry | null): void {
        this.picked = entry;
    }

    setVisibility(visible: boolean): void {
        this.visible = visible;
    }
}
