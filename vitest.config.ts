import { defineConfig } from 'vitest/config'

// Unit tests only: no network, no API keys, no database. Evals are separate (npm run eval).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
