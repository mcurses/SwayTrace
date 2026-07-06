/**
 * E55.1 — room car policy. The server records + distributes the policy
 * string ('any' | 'fixed:<carType>', validated in RoomStore); clients
 * enforce it on themselves. Honest-client model, consistent with the
 * relayed authority design (E04 anti-cheat stays deferred).
 */

export type CarPolicy =
    | { kind: 'any' }
    | { kind: 'fixed'; car: string };

export function parseCarPolicy(policy: string | null | undefined): CarPolicy {
    if (typeof policy === 'string' && policy.startsWith('fixed:')) {
        const car = policy.slice('fixed:'.length);
        if (car.length > 0) return { kind: 'fixed', car };
    }
    return { kind: 'any' };
}

/**
 * The car the local player should drive under `policy`, given the car
 * they personally picked. Returns `ownChoice` when the policy doesn't
 * constrain it.
 */
export function carForPolicy(policy: string | null | undefined, ownChoice: string): string {
    const parsed = parseCarPolicy(policy);
    return parsed.kind === 'fixed' ? parsed.car : ownChoice;
}
