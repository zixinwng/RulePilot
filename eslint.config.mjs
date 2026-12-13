// Minimal self-contained lint contract. Full ESLint wiring lands with the UI batch.
export default [
  {
    files: ['**/*.{ts,tsx,mjs}'],
    rules: {
      'no-console': 'off',
      'no-debugger': 'error',
    },
  },
];
