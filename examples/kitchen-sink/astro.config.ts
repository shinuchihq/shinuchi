import shell from '@shinuchi/core';
import { defineConfig } from 'astro/config';
import almanac from './src/modules/almanac';

export default defineConfig({
  integrations: [shell({ modules: [almanac] })],
});
