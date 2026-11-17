interface GameLoopConfig {
    fixedStepMs: number;
    maxSteps: number;
    onStep: (stepMs: number) => void;
    onFrame: (now: number) => void;
}

export class GameLoop {
    private config: GameLoopConfig;
    private animationId: number | null = null;
    private accMs: number = 0;
    private lastNow: number = 0;

    constructor(config: GameLoopConfig) {
        this.config = config;
    }

    start(): void {
        if (this.animationId !== null) {
            return; // Already running
        }
        
        this.lastNow = performance.now();
        this.accMs = 0;
        this.animationId = requestAnimationFrame(this.frame);
    }

    stop(): void {
        if (this.animationId !== null) {
            cancelAnimationFrame(this.animationId);
            this.animationId = null;
        }
    }

    /**
     * P058 — fraction of the next fixed step already accumulated. Used
     * by the renderer to interpolate the local car between physics
     * ticks so its visible position stays smooth even when render
     * frames don't align with the 120Hz physics rate (the classic
     * fixed-step aliasing wobble).
     */
    getInterpAlpha(): number {
        return this.config.fixedStepMs > 0 ? this.accMs / this.config.fixedStepMs : 0;
    }

    private frame = (now: number): void => {
        const deltaTime = Math.min(now - this.lastNow, 250);
        this.lastNow = now;
        this.accMs += deltaTime;

        let steps = 0;
        while (this.accMs >= this.config.fixedStepMs && steps < this.config.maxSteps) {
            this.config.onStep(this.config.fixedStepMs);
            this.accMs -= this.config.fixedStepMs;
            steps++;
        }

        // E62.1 — the cap was hit and whole steps are still owed: the device
        // cannot keep up. Drop the owed steps instead of carrying them, or
        // every later frame runs at the cap and the game never catches up.
        // The game runs slower than real time for that spell; it does not
        // fast-forward afterwards.
        if (steps >= this.config.maxSteps && this.accMs >= this.config.fixedStepMs) {
            this.accMs %= this.config.fixedStepMs;
        }

        this.config.onFrame(now);
        
        if (this.animationId !== null) {
            this.animationId = requestAnimationFrame(this.frame);
        }
    }
}
