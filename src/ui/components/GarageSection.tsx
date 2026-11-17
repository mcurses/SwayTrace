import React from 'react';
import { Group, Stack, Text, TextInput } from '@mantine/core';
import Session from '../../components/Session/Session';
import CarData from '../../components/Car/CarData';
import AccountSection from './AccountSection';
import CarCard from './CarCard';
import Pill from './Pill';

/**
 * E57.2 — Garage tab: player identity + car choice with visible stat
 * hints (the 2.33× engine-force spread was invisible in the old plain
 * dropdown), plus the sign-in block.
 */
export default function GarageSection({ session, carTypes, actions, lockedCar }: {
    session: Session;
    carTypes: string[];
    actions: { setPlayerName(name: string): void; setCarType(name: string): void };
    lockedCar: string | null;
}) {
    const maxForce = Math.max(...carTypes.map((c) => CarData.getByName(c)?.engineForce ?? 0.1), 0.01);
    const maxTurn = Math.max(...carTypes.map((c) => {
        const t = CarData.getByName(c)?.turnRate;
        return typeof t === 'number' ? t : 0.01;
    }), 0.001);

    return (
        <Stack gap="md" data-testid="garage-section">
            <TextInput
                label="Player name"
                size="sm"
                value={session.playerName}
                maxLength={8}
                onChange={(e) => actions.setPlayerName(e.currentTarget.value.slice(0, 8))}
                style={{ maxWidth: 240 }}
            />
            <div>
                <Group gap={6} mb={4}>
                    <Text size="sm" fw={500}>Car</Text>
                    {lockedCar && (
                        <Pill tone="warn">room rule: everyone drives {lockedCar}</Pill>
                    )}
                </Group>
                <Group gap="sm" align="stretch">
                    {carTypes.map((name) => {
                        const ct = CarData.getByName(name);
                        const force = ct?.engineForce ?? 0;
                        const turn = typeof ct?.turnRate === 'number' ? (ct.turnRate as unknown as number) : 0;
                        const selected = session.carType === name;
                        return (
                            <CarCard
                                key={name}
                                name={name}
                                speed={(force / maxForce) * 100}
                                grip={maxTurn > 0 ? (turn / maxTurn) * 100 : 0}
                                selected={selected}
                                disabled={!!lockedCar}
                                onPick={() => actions.setCarType(name)}
                            />
                        );
                    })}
                </Group>
            </div>
            <AccountSection playerName={session.playerName} />
        </Stack>
    );
}
