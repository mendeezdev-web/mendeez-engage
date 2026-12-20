import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@': src('./src'),
      'server-only': src('./src/server/testing/server-only-stub.ts'),
    },
  },
  test: { include: ['src/**/*.test.ts'], environment: 'node', testTimeout: 30000 },
})
