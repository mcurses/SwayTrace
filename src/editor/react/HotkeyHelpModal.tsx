/**
 * Mantine version of the editor hotkey help modal. Same content as the
 * old imperative DOM modal in EditorManager.openHotkeyHelp(), plus
 * Cmd+C / Cmd+V (mountains) and Undo / Redo entries the legacy version
 * forgot. Driven by the same `onShowHelp` callback the action bar
 * button already fires.
 */
import React from 'react';
import { Modal, ScrollArea, Stack, Table, Text, Title } from '@mantine/core';

interface HotkeyHelpModalProps {
    opened: boolean;
    onClose: () => void;
}

interface Section {
    title: string;
    rows: [string, string][];
}

const SECTIONS: Section[] = [
    {
        title: 'Tools',
        rows: [
            ['V', 'Select tool'],
            ['P', 'Pen tool (add nodes)'],
            ['L', 'Finish-line tool'],
            ['D', 'Decoration tool (auto-opens sprite palette)'],
            ['R', 'Brush tool (paint along path)'],
            ['M', 'Mountain brush (click or drag to place terrain)'],
            ['Esc', 'Back to Select + clear selection'],
        ],
    },
    {
        title: 'View',
        rows: [
            ['F', 'Fit centerline to viewport'],
            ['1', 'Reset zoom to 1:1, center'],
            ['Tab', 'Toggle 2.5D preview'],
            ['?', 'Toggle scale anchor (car silhouette)'],
            ['H', 'Toggle depth HUD'],
            ['X', 'Toggle cross-section diagram'],
            ['Mouse wheel', 'Zoom toward cursor'],
            ['Pinch (trackpad)', 'Zoom toward cursor'],
            ['Trackpad scroll / middle-drag / Cmd+drag', 'Pan'],
        ],
    },
    {
        title: 'Selection & edit',
        rows: [
            ['Click + drag in empty space', 'Marquee select (nodes + mountains)'],
            ['Shift+click', 'Add to selection / toggle membership'],
            ['Cmd+A', 'Select all nodes'],
            ['Cmd+C / Cmd+V', 'Copy / paste selected mountains'],
            ['Cmd+Z / Cmd+Shift+Z', 'Undo / Redo'],
            ['Delete / Backspace', 'Delete selection (>5 asks confirm)'],
            ['[ / ]', 'Layer down / up (selected nodes or decoration)'],
            ['B', 'Open Bridge Wizard (needs 2+ points)'],
            ['Alt+drag decoration', 'Rotate'],
            ['Shift+drag decoration', 'Scale'],
            ['Drag selected mountain(s)', 'Move all selected'],
            ['Shift+drag selected mountain(s)', 'Scale all selected'],
        ],
    },
];

export function HotkeyHelpModal({ opened, onClose }: HotkeyHelpModalProps): React.ReactElement {
    return (
        <Modal
            opened={opened}
            onClose={onClose}
            title={<Title order={4} c="yellow.4">Editor hotkeys</Title>}
            size="lg"
            scrollAreaComponent={ScrollArea.Autosize}
            centered
        >
            <Stack gap="lg">
                {SECTIONS.map((sec) => (
                    <div key={sec.title}>
                        <Text size="sm" fw={700} c="blue.3" mb={6}>{sec.title}</Text>
                        <Table withRowBorders={false} verticalSpacing={4} fz="xs">
                            <Table.Tbody>
                                {sec.rows.map(([key, desc]) => (
                                    <Table.Tr key={key}>
                                        <Table.Td style={{ whiteSpace: 'nowrap', verticalAlign: 'top', color: '#ffd078', width: '40%' }}>
                                            {key}
                                        </Table.Td>
                                        <Table.Td>{desc}</Table.Td>
                                    </Table.Tr>
                                ))}
                            </Table.Tbody>
                        </Table>
                    </div>
                ))}
            </Stack>
        </Modal>
    );
}
