import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    // On a developer's machine the suite runs on a quarter of the cores. Left to
    // its default of every core but one, it started eleven workers on a
    // 12-core Mac and finished no sooner than with three or four (about 31
    // seconds either way), while it took the whole machine and a gigabyte more
    // memory away from whatever the person was doing. CI runners have a few
    // cores and nothing else to do, so they keep the default.
    maxWorkers: process.env.CI ? undefined : '25%',
  },
});
