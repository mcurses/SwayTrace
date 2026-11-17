/** Where the REST API of the game server lives, seen from this page. */
export function defaultApiBaseUrl(): string {
    if (typeof location === 'undefined') return 'http://localhost:3000';
    switch (location.hostname) {
        case 'localhost':
        case '127.0.0.1':
            return 'http://localhost:3000';
        case 'cars.puhoy.net':
            return 'https://cars.puhoy.net';
        default:
            return `${location.protocol}//${location.host}`;
    }
}
