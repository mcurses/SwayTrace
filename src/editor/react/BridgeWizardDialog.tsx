import React, { useState } from 'react';
import { Button, Checkbox, Group, Modal, NativeSelect, Stack, Text, TextInput } from '@mantine/core';
import {
    BRIDGE_MAX_LAUNCH, BRIDGE_MAX_LAYER, BRIDGE_MIN_LAYER, BridgeWizardOptions, buildBridgeOptions,
} from '../bridgeWizard';

export interface BridgeWizardInfo {
    nodeCount: number;
    defaultLayer: number;
}

/**
 * E63.7 — the bridge wizard as a dialog of the app (it was hand-built DOM).
 * Same fields and the same input check (`parseBridgeWizardInput`, through
 * `buildBridgeOptions`). A wrong entry keeps the dialog open and says why.
 */
export function BridgeWizardBody(props: {
    nodeCount: number;
    defaultLayer: number;
    onSubmit: (options: BridgeWizardOptions) => void;
    onCancel: () => void;
}): React.ReactElement {
    const [layer, setLayer] = useState(String(props.defaultLayer));
    const [kind, setKind] = useState<'portal' | 'ramp'>('portal');
    const [launch, setLaunch] = useState('0');
    const [rails, setRails] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = (): void => {
        const result = buildBridgeOptions(layer, launch, kind, rails);
        if ('error' in result) {
            setError(result.error);
            return;
        }
        setError(null);
        props.onSubmit(result.options);
    };

    return (
        <form
            onSubmit={(e) => { e.preventDefault(); submit(); }}
            data-testid="bridge-wizard"
        >
            <Stack gap="sm">
                <Text size="sm" c="dimmed">{`Bridge wizard (${props.nodeCount} nodes)`}</Text>
                <TextInput
                    id="bw-layer"
                    type="number"
                    label="Target layer"
                    min={BRIDGE_MIN_LAYER}
                    max={BRIDGE_MAX_LAYER}
                    step={1}
                    value={layer}
                    onChange={(e) => setLayer(e.currentTarget.value)}
                    data-autofocus
                />
                <NativeSelect
                    id="bw-kind"
                    label="Kind"
                    value={kind}
                    onChange={(e) => setKind(e.currentTarget.value === 'ramp' ? 'ramp' : 'portal')}
                    data={[
                        { value: 'portal', label: 'portal' },
                        { value: 'ramp', label: 'ramp (launches car)' },
                    ]}
                />
                <TextInput
                    id="bw-launch"
                    type="number"
                    label="Launch Z velocity"
                    min={0}
                    max={BRIDGE_MAX_LAUNCH}
                    step={50}
                    value={launch}
                    onChange={(e) => setLaunch(e.currentTarget.value)}
                />
                <Checkbox
                    id="bw-rails"
                    label="Add side rails"
                    checked={rails}
                    onChange={(e) => setRails(e.currentTarget.checked)}
                />
                {error && <Text id="bw-error" role="alert" size="sm" c="red.4">{error}</Text>}
                <Group justify="flex-end" gap="sm">
                    <Button variant="default" onClick={props.onCancel} id="bw-cancel">Cancel</Button>
                    <Button type="submit" id="bw-ok" data-testid="bridge-build">Build bridge</Button>
                </Group>
            </Stack>
        </form>
    );
}

export function BridgeWizardDialog(props: {
    info: BridgeWizardInfo | null;
    onSubmit: (options: BridgeWizardOptions) => void;
    onCancel: () => void;
}): React.ReactElement {
    return (
        <Modal opened={props.info !== null} onClose={props.onCancel} title="Bridge Wizard" centered zIndex={3000}>
            {props.info && (
                <BridgeWizardBody
                    nodeCount={props.info.nodeCount}
                    defaultLayer={props.info.defaultLayer}
                    onSubmit={props.onSubmit}
                    onCancel={props.onCancel}
                />
            )}
        </Modal>
    );
}
