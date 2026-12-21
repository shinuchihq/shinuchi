// The Markdown dialect (§7.3) in its canonical spelling, one item per feature. T-CMS-1 puts each item,
// then all of them joined, through Sveltia's editor and requires them back unchanged (§17.2).
export interface DialectItem {
  name: string;
  markdown: string;
}

export const DIALECT: DialectItem[] = [
  {
    name: 'headings ## to ####',
    markdown: '## Second level\n\n### Third level\n\n#### Fourth level',
  },
  {
    name: 'emphasis, strong, strikethrough and code',
    markdown: 'Some _emphasis_, some **strong** text, ~~a mistake~~ and `inline code`.',
  },
  {
    name: 'links and autolinks',
    markdown: 'A [link](https://example.com/page) and an autolink: https://example.com/other.',
  },
  {
    name: 'bullet lists, nested with four spaces',
    markdown: '- One\n- Two\n    - Two and a half\n- Three',
  },
  { name: 'numbered lists', markdown: '1. First\n2. Second\n3. Third' },
  { name: 'task lists', markdown: '- [x] Done\n- [ ] Not yet' },
  { name: 'a quote', markdown: '> A plain quote, which stays a quote.' },
  { name: 'a callout', markdown: '> [!NOTE]\n> Read this first.' },
  { name: 'a thematic break', markdown: 'Before the break.\n\n***\n\nAfter the break.' },
  {
    name: 'a fenced code block',
    markdown: '```js\nconst answer = 42;\nconsole.log(answer);\n```',
  },
  {
    name: 'an aligned table',
    markdown: '| Item | Price |\n| :--- | ---: |\n| Tea | 20 |\n| Coffee | 35 |',
  },
  { name: 'footnotes', markdown: 'A claim.[^1]\n\n[^1]: The source of the claim.' },
  {
    name: 'a figure with a caption',
    markdown: '![A lake at dawn](./lake.webp "Morning at the lake")',
  },
  {
    name: 'a video link alone on its line',
    markdown: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  },
  {
    name: 'raw HTML',
    markdown: '<details>\n<summary>More</summary>\n\nHidden until opened.\n\n</details>',
  },
  { name: 'inline math', markdown: "Euler's identity: $e^{i\\pi} + 1 = 0$." },
  { name: 'display math', markdown: '$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$' },
  { name: 'prices stay prose', markdown: 'It cost $5 and later $10.' },
];

/** The whole fixture: every item, in order. */
export const DIALECT_POST = DIALECT.map((item) => item.markdown).join('\n\n');
