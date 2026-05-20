const tseslint = require('@typescript-eslint/eslint-plugin');
const tsparser = require('@typescript-eslint/parser');

module.exports = [
    {
        ignores: ['node_modules/**', 'dist/**', '**/*.d.ts'],
    },
    {
        files: ['src/**/*.ts', 'src/**/*.tsx'],
        languageOptions: {
            parser: tsparser,
            parserOptions: {
                ecmaVersion: 2022,
                sourceType: 'module',
            },
            globals: {
                window: 'readonly',
                document: 'readonly',
                console: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                setInterval: 'readonly',
                clearInterval: 'readonly',
                requestAnimationFrame: 'readonly',
                cancelAnimationFrame: 'readonly',
                performance: 'readonly',
                WebSocket: 'readonly',
                HTMLCanvasElement: 'readonly',
                HTMLImageElement: 'readonly',
                HTMLElement: 'readonly',
                CanvasRenderingContext2D: 'readonly',
                Image: 'readonly',
                KeyboardEvent: 'readonly',
                MouseEvent: 'readonly',
                Event: 'readonly',
                URLSearchParams: 'readonly',
                localStorage: 'readonly',
            },
        },
        plugins: {
            '@typescript-eslint': tseslint,
        },
        rules: {
            'no-eval': 'error',
            'no-new-func': 'error',
            'no-debugger': 'error',
            'no-undef': 'off', // TS handles this
            'no-unused-vars': 'off',
            '@typescript-eslint/no-unused-vars': 'off',
            'no-empty': ['warn', { allowEmptyCatch: true }],
        },
    },
];
