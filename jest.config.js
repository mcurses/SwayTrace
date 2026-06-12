module.exports = {
  transform: {
    // Match .ts AND .tsx (E32 introduced React component tests; the
    // old `\.ts?$` pattern only caught .ts / .t).
    // E45.2 — the project tsconfig moved to module:es2020 (webpack
    // code-splitting); Jest's CJS runtime needs commonjs, so override
    // here. All other tsconfig options still come from tsconfig.json.
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs' } }],
  },
  // P049 — d3-contour 4.x + d3-array 3.x ship as ESM, which Jest's
  // CJS runtime can't parse. Map to each package's UMD dist bundle.
  moduleNameMapper: {
    '^d3-contour$': '<rootDir>/node_modules/d3-contour/dist/d3-contour.js',
    '^d3-array$': '<rootDir>/node_modules/d3-array/dist/d3-array.js',
  },
};
// module.exports = {
//   testEnvironment: 'node',
//   testMatch: ['**/tests/**/*.test.ts'],
// };
