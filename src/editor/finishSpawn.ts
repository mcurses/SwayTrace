/**
 * Where a car is put on a track's start line, in world units: the middle of
 * the line, facing across it. Shared by the editor (test drive) and the play
 * side (leaving the editor).
 */
export function finishSpawnFromLine(
    finishLine: { a: { x: number; y: number }; b: { x: number; y: number } } | undefined | null,
    scale: number,
): { x: number; y: number; angle: number } | null {
    if (!finishLine) return null;
    const dx = finishLine.b.x - finishLine.a.x;
    const dy = finishLine.b.y - finishLine.a.y;
    return {
        x: ((finishLine.a.x + finishLine.b.x) / 2) * scale,
        y: ((finishLine.a.y + finishLine.b.y) / 2) * scale,
        angle: Math.atan2(dy, dx) + Math.PI / 2,
    };
}
