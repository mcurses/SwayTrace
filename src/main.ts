import Game from "./Game";
import RuntimeShell from "./runtime/RuntimeShell";
import AgentFacade from "./agent/AgentFacade";

const runtime = new RuntimeShell({
    createGame: (services) => new Game(services),
});

if (document.readyState === "complete") {
    runtime.start()
        .then((game) => {
            if (typeof window !== "undefined") {
                (window as any).__SWAYTRACE_AGENT__ = new AgentFacade(game);
            }
        })
        .catch((error) => {
            console.error("Failed to start game runtime", error);
        });
}

if (typeof window !== "undefined") {
    (window as any).__PRISM_RUNTIME__ = runtime;
}

export default runtime;
