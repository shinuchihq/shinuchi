import shell from '@shinuchi/core';
import { defineConfig } from 'astro/config';
import almanac from './src/modules/almanac';
import { ink, paper } from './src/themes';

export default defineConfig({
  integrations: [shell({ modules: [almanac], themes: [paper, ink] })],
});
