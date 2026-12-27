// Dev's content refresh (Build tab, Content loading): a burst of saves gives one refresh, and a
// mistake in a file is printed without stopping the next one.
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { refreshOnEdit } from '../src/content/refresh.js';

const root = join('/', 'site');
const refresh = vi.fn<(options: { loaders: string[] }) => Promise<void>>();
const error = vi.fn();
let change: (event: string, path: string) => void;

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockReset().mockResolvedValue();
  error.mockReset();
  refreshOnEdit(root, { on: (_all, listener) => (change = listener) }, refresh, { error });
});
afterEach(() => {
  vi.useRealTimers();
});

it('refreshes all four collections once for several files saved together', async () => {
  change('unlink', join(root, 'src/content/posts/old-name/index.md'));
  change('add', join(root, 'src/content/posts/new-name/index.md'));
  await vi.runAllTimersAsync();
  expect(refresh.mock.calls).toEqual([
    [
      {
        loaders: [
          '@shinuchi/core:posts',
          '@shinuchi/core:pages',
          '@shinuchi/core:authors',
          '@shinuchi/core:tags',
        ],
      },
    ],
  ]);
});

it('watches /media/, and leaves every other file alone', async () => {
  change('change', join(root, 'src/styles/custom.css'));
  change('change', join(root, 'src/content.config.ts'));
  await vi.runAllTimersAsync();
  expect(refresh).not.toHaveBeenCalled();
  change('add', join(root, 'public/media/lake.jpg'));
  await vi.runAllTimersAsync();
  expect(refresh).toHaveBeenCalledOnce();
});

it('prints a mistake and refreshes again at the next save', async () => {
  const post = join(root, 'src/content/posts/a-post/index.md');
  refresh.mockRejectedValueOnce(new Error('title: Required'));
  change('change', post);
  await vi.runAllTimersAsync();
  expect(error).toHaveBeenCalledWith('title: Required');
  change('change', post);
  await vi.runAllTimersAsync();
  expect(refresh).toHaveBeenCalledTimes(2);
});
