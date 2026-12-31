// The Markdown dialect (§7.3) in its canonical spelling, one item per feature. T-CMS-1 puts each item,
// then all of them joined, through Sveltia's editor and requires them back unchanged (§17.2).
export interface DialectItem {
  name: string;
  markdown: string;
}

export const CHART =
  '```block chart\ntype: bar\nx: Day\ny: Visitors\ndescription: Visits rose.\ndata: |-\n  Mon,2\n  Tue,5\n```';

export const EXPLORER =
  '```block explorer\nmode: values\ndescription: Double a number.\nsliders:\n  - name: n\n    label: Number\n    min: 0\n    max: 10\n    step: 0.5\n    start: 3\nformulas:\n  - label: Double\n    formula: n * 2\n```';

// CP-0007 phase 2, each in the spelling the editor writes.
export const DETAILS =
  '```block details\nitems:\n  - title: Can I bring a friend?\n    body: Yes, **one** friend. [Directions](/visit/)\n  - title: Is it free?\n    body: Yes.\n```';

export const BUTTON = '```block button\nlabel: Book a table\nhref: /visit/#book\n```';

export const MENU =
  '```block menu\nsections:\n  - title: Lunch\n    items:\n      - name: Soup\n        description: Lentil\n        price: £4\n        tags:\n          - vegan\n          - seasonal\n      - name: Toast\n        price: "4.50"\n        tags:\n          - vegan\n```';

export const GALLERY =
  '```block gallery\nimages:\n  - image: ./lake.webp\n    alt: A lake at dawn\n    caption: Day one\n  - image: ./hill.webp\n    alt: A green hill under a pale sky\n```';

export const STEPPER =
  '```block stepper\ntitle: Finding the lake\nsteps:\n  - image: ./hill.webp\n    alt: A green hill under a pale sky\n    caption: Climb the hill\n  - image: ./lake.webp\n    alt: A lake at dawn\n    caption: Walk down to the water\n```';

export const SIMULATION =
  '```block simulation\nfile: ./demo.html\nstill: ./lake.webp\ndescription: A dial begins at zero.\nheight: 360\n```';

export const COMPARE =
  '```block compare\nimages:\n  - image: ./lake.webp\n    alt: A lake at dawn\n    label: Before\n  - image: ./hill.webp\n    alt: A green hill under a pale sky\n    label: After\n```';

export const RECIPE =
  '```block recipe\nname: Lemon cake\nid: lemon-cake\nimage: ./lake.webp\nalt: A lemon cake on a plate\nservings: 4\nprepMinutes: 15\ncookMinutes: 45\ningredients:\n  - items:\n      - quantity: "250"\n        unit: g\n        item: flour\n      - quantity: 1/2\n        item: lemon\n      - item: salt to taste\n  - group: For the drizzle\n    items:\n      - quantity: 1 1/2\n        unit: tbsp\n        item: icing sugar\nsteps:\n  - Heat the oven to 180 °C.\n  - Bake for 45 minutes.\nnotes: Keeps for three days.\n```';

// CP-0008: a block from a file the example site carries (src/blocks/rosehip/).
export const FILE_BLOCK =
  '```block rosehip/quiz\nquestion: Which is a ranunculus?\nchoices:\n  - text: The buttercup\n    right: true\n  - text: The daisy\npercent: 64\nwhy: Buttercups are **wild ranunculus**.\nasked: 2027-03-12\n```';

// And one with its maker's own code, which core asks a picture, a description and a height for.
export const SEALED_BLOCK =
  '```block rosehip/bouquet\nstill: /media/hill.webp\ndescription: Stems beside a total.\nheight: 220\ncurrency: £\nflowers:\n  - name: Ranunculus\n    price: 3\n  - name: Anemone\n    price: 2.5\nwrap: 4\n```';

export const CONTENTS = '```block contents\ndepth: 3\n```';

export const EVENT =
  '```block event\nid: 7hq3vx\ntitle: Wine tasting night\nstart: 2030-03-12T19:00\nend: 2030-03-12T22:00\nplace: The Old Mill, 4 River Lane\nprice: £30\ntickets: https://tickets.example.com/wine-night\n```';

export const PLACE = '```block place\nplace: hall\n```';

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
  { name: 'an explorer block', markdown: EXPLORER },
  { name: 'a chart block', markdown: CHART },
  { name: 'a details block', markdown: DETAILS },
  { name: 'a button block', markdown: BUTTON },
  { name: 'a menu block', markdown: MENU },
  { name: 'a gallery block', markdown: GALLERY },
  { name: 'a stepper block', markdown: STEPPER },
  { name: 'a contents block', markdown: CONTENTS },
  { name: 'a compare block', markdown: COMPARE },
  { name: 'a recipe block', markdown: RECIPE },
  { name: 'an event block', markdown: EVENT },
  { name: 'a place block', markdown: PLACE },
  { name: 'a simulation block', markdown: SIMULATION },
  { name: 'a block from a file', markdown: FILE_BLOCK },
  { name: 'a sealed block from a file', markdown: SEALED_BLOCK },
  {
    name: 'code with a title and marked lines',
    markdown:
      '```js title="app.js" {2,4-6} ins={3} del={5}\none()\ntwo()\nthree()\nfour()\nfive()\nsix()\n```',
  },
  {
    name: 'code tabs',
    markdown: '```sh tab="npm"\nnpm install\n```\n\n```sh tab="pnpm"\npnpm install\n```',
  },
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
