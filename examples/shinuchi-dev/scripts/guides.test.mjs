// @ts-check
// shinuchi.dev's pages from the guides (M6.4).
import { describe, expect, it } from 'vitest';
import { guidePage } from './guides.mjs';

describe('guidePage', () => {
  it('takes the title and description from the guide, and points guide links at their pages', () => {
    const guide =
      '# Moving from Substack\n\nBring your [posts](https://example.com) and **subscribers**.\n\n' +
      'Do it after [setup](setup.md) step 6, or see [Kit](setup.md#using-kit-instead), [above](#top) and [the code](https://example.com/a.md).\n';
    expect(guidePage('substack.md', guide)).toBe(
      '---\ntitle: "Moving from Substack"\ndescription: "Bring your posts and subscribers."\ndraft: false\n---\n\n' +
        'Bring your [posts](https://example.com) and **subscribers**.\n\n' +
        'Do it after [setup](/setup/) step 6, or see [Kit](/setup/#using-kit-instead), [above](#top) and [the code](https://example.com/a.md).\n',
    );
  });

  it('keeps a description within 300 characters, ending at a word', () => {
    const page = guidePage('long.md', `# Long\n\n${'word '.repeat(100)}\n`);
    const description = /description: "(.*)"/.exec(page)?.[1] ?? '';
    expect(description.length).toBeLessThanOrEqual(300);
    expect(description).toMatch(/word…$/);
  });

  it('refuses a guide with no title on its first line', () => {
    expect(() => guidePage('x.md', 'No title\n')).toThrow(/docs\/guides\/x\.md has no "# Title"/);
  });
});
