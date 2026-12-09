import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/zetamax/',
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
