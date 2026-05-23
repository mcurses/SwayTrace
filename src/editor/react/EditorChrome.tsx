/**
 * Root view of the editor chrome. Story 16.1 ships an empty placeholder
 * — real panels land in S2 (tool palette + action bar) and S3 (context
 * inspector).
 */
import React from 'react';
import { EditorUICallbacks } from '../editorChromeTypes';
import { EditorChromeState } from './EditorChromeAdapter';

interface EditorChromeProps {
    state: EditorChromeState;
    callbacks: EditorUICallbacks;
}

export function EditorChrome(_props: EditorChromeProps): React.ReactElement | null {
    // Placeholder. S2 fills this in.
    return null;
}
