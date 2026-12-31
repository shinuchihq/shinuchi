// A fenced block is still code to other Markdown tools. Consume it before Shiki (§7.3).
import type { Root, RootContent } from 'mdast';
import { SKIP, visit } from 'unist-util-visit';
import {
  allFields,
  BLOCK_NAME,
  blockFilePath,
  componentValues,
  readValues,
  type BlockInfo,
} from './block-file.js';
import { sealedSettings } from './block-sealed.js';
import { drawTemplateBlock } from './block-draw.js';
import { BLOCK_UNAVAILABLE, BLOCK_WARNINGS, drawPlain } from './block-plain.js';
import {
  blockSettings,
  drawBlock,
  isPhaseTwoKind,
  placeFragment,
  readBlock,
  UNAVAILABLE,
} from './block-kinds.js';
import { chartHtml, chartRows, escape, readChart, type Chart } from './chart.js';
import type { Explorer } from './explorer-model.js';
import { COMPARE_UNAVAILABLE, drawCompare, readCompare } from './compare.js';
import { CONTENTS_UNAVAILABLE, contentsPlaceholder, readContents, unlisted } from './contents.js';
import {
  calendarPath,
  drawEvent,
  duplicateEventWarning,
  EVENT_UNAVAILABLE,
  readEvent,
  resolveEvent,
  type EventFact,
} from './event.js';
import { explorerHtml, readExplorer } from './explorer.js';
import {
  DEFAULT_BLOCK_SITE,
  drawPlace,
  findPlace,
  noPlacesWarning,
  PLACE_UNAVAILABLE,
  readPlace,
  unknownPlaceWarning,
  type BlockSite,
  type Place,
} from './place.js';
import {
  drawRecipe,
  duplicateRecipeWarning,
  jumpLinks,
  printPath,
  readRecipe,
  recipeFact,
  RECIPE_UNAVAILABLE,
  type RecipeFact,
} from './recipe.js';
import {
  drawSealed,
  drawSimulation,
  readSimulation,
  SIMULATION_HEIGHT,
  SIMULATION_UNAVAILABLE,
  type SimulationFact,
} from './simulation.js';
import { remarkHeadingLevels } from './remark-heading-levels.js';
import { remarkImages } from './remark-images.js';
import { frontmatterOf, lineOf, warn, type VFileLike } from './shared.js';

export type Picture = Chart | Explorer;

export interface ChartOutput {
  postUrl: string;
  charts?: ReadonlyMap<string, string>;
  /** Whether the post is live, so email may link to it (a test of a draft may not). */
  live?: boolean;
  /** The ids of this post's recipes that have a public print page (loader.ts). */
  recipes?: readonly string[];
  /** The ids of this post's events that have a public calendar file (loader.ts). */
  events?: readonly string[];
  /** Saved places, the site's zone and language, for place and event blocks. */
  site?: BlockSite;
  /** The blocks the site's files and modules add (CP-0008). */
  kinds?: readonly BlockInfo[];
  /** The email and feed versions modules' components drew, by blockKey (finish.ts). */
  drawn?: ReadonlyMap<string, string>;
  /** Whether Post blocks are on: without them, a file's block shows its plain list. */
  drawKinds?: boolean;
  /** The build time, UTC: dated place exceptions that have passed are left out. */
  now?: string;
}

/** Post blocks' settings for the web stage, with what place and event blocks need of the site. */
export interface BlockOptions {
  enabled: boolean;
  places?: readonly Place[];
  timeZone?: string;
  language?: string;
  /** The blocks the site's files add (CP-0008). */
  kinds?: readonly BlockInfo[];
}

/** One use of a module's block, which the page draws with the module's component (CP-0008). */
export interface ModuleUse {
  name: string;
  line: number | null;
  values: Record<string, unknown>;
}

/** The same block with the same values is drawn once for every email and feed that holds it. */
export const blockKey = ({ name, values }: Pick<ModuleUse, 'name' | 'values'>): string =>
  JSON.stringify([name, values]);

function still(chart: Picture, output: ChartOutput, email: boolean): string {
  const image = output.charts?.get(JSON.stringify(chart));
  if (!image) return 'mode' in chart ? explorerHtml(chart, false) : chartHtml(chart, false);
  const src = new URL(image, output.postUrl).href;
  const size = email
    ? 'width="600" height="320" style="width:100%;max-width:600px;height:auto"'
    : 'width="960" height="512"';
  return `<img src="${escape(src)}" alt="${escape(chart.description)}" ${size}>`;
}

const modulePlace = (index: number, children: RootContent[]): RootContent =>
  ({
    type: 'shellBlock',
    data: { hName: 'shell-block', hProperties: { dataUse: String(index) } },
    children,
  }) as unknown as RootContent;

/** The processor the plugin is attached to: its parser reads a details block's answers. */
interface Parser {
  parse(document: string): Root;
}

export function remarkBlocks(options: BlockOptions, channel: 'web' | 'feed' | 'email') {
  const { enabled } = options;
  const webSite: BlockSite = {
    places: options.places ?? DEFAULT_BLOCK_SITE.places,
    timeZone: options.timeZone ?? DEFAULT_BLOCK_SITE.timeZone,
    language: options.language ?? DEFAULT_BLOCK_SITE.language,
  };
  return function (this: Parser) {
    const parse = (document: string) => this.parse(document);
    return (tree: Root, file: VFileLike): void => {
      const front = frontmatterOf(file);
      const output = (channel === 'feed' ? front.shellFeed : front.shellEmail) as
        ChartOutput | undefined;
      const kinds = (channel === 'web' ? options.kinds : output?.kinds) ?? [];
      const drawKinds = channel === 'web' ? enabled : output?.drawKinds === true;
      const site = channel === 'web' ? webSite : (output?.site ?? DEFAULT_BLOCK_SITE);
      const charts: Picture[] = [];
      const recipes: RecipeFact[] = [];
      const recipeIds = new Set<string>();
      const events: EventFact[] = [];
      const eventIds = new Set<string>();
      const simulations: SimulationFact[] = [];
      const modules: ModuleUse[] = [];
      let steppers = 0;
      /** How many blocks of the site's files the post has used so far, and which. */
      let uses = 0;
      const used = new Set<string>();
      visit(tree, 'code', (node, index, parent) => {
        if (node.lang !== 'block' || !parent || index === undefined) return;
        const kind = node.meta?.trim();
        // A details answer or a markdown field is Markdown, read by this processor with core's
        // heading and image steps. A fence inside it stays code: blocks don't nest.
        const fragment = (markdown: string) => {
          const part = parse(markdown);
          remarkHeadingLevels()(part);
          remarkImages()(part);
          // A closed answer's headings stay out of a contents list: its links would land on
          // text readers can't see.
          visit(part, 'heading', unlisted);
          return placeFragment(part, node.position);
        };
        if (kind !== undefined && BLOCK_NAME.test(kind)) {
          const at = lineOf(node);
          const info = kinds.find((k) => k.name === kind);
          const raw = blockSettings(node.value);
          if (raw === null) {
            warn(file, at, BLOCK_WARNINGS.unreadable(kind));
            parent.children[index] = { type: 'html', value: `<p>${BLOCK_UNAVAILABLE}</p>` };
            return;
          }
          // Email and feeds repeat the page's drawing, so only the page warns.
          if (info === undefined && channel === 'web') warn(file, at, BLOCK_WARNINGS.unknown(kind));
          const read = info && drawKinds ? readValues(allFields(info), raw) : undefined;
          const problem = read?.problems[0];
          if (problem !== undefined) warn(file, at, BLOCK_WARNINGS.values(kind, problem));
          if (info?.tier === 'sealed' && read !== undefined && problem === undefined) {
            const live = channel === 'feed' || output?.live === true;
            const { still = '', description = '', height } = read.values;
            const nodes = drawSealed(
              kind,
              {
                still: typeof still === 'string' ? still : '',
                description: typeof description === 'string' ? description : '',
                height: Number(height ?? SIMULATION_HEIGHT.usual),
              },
              {
                channel,
                enabled,
                line: at,
                index: simulations.length,
                postUrl: live && output ? output.postUrl : null,
              },
            );
            if (channel === 'web')
              simulations.push({
                file: blockFilePath(kind),
                line: at,
                settings: sealedSettings(info.fields, read.values),
              });
            parent.children.splice(index, 1, ...nodes);
            return [SKIP, index + nodes.length];
          }
          if (info?.html !== undefined && read !== undefined && problem === undefined) {
            const live = channel === 'feed' || output?.live === true;
            const drawn = drawTemplateBlock(info, read.values, {
              channel,
              line: at,
              number: ++uses,
              language: site.language,
              timeZone: site.timeZone,
              postUrl: live && output ? output.postUrl : null,
              fragment,
            });
            if (drawn !== null) {
              for (const message of drawn.problems)
                warn(file, at, BLOCK_WARNINGS.cleaned(kind, message));
              used.add(kind);
              parent.children.splice(index, 1, ...drawn.nodes);
              return [SKIP, index + drawn.nodes.length];
            }
            warn(file, at, BLOCK_WARNINGS.large(kind));
          }
          const { nodes, cut } = drawPlain(raw, info ? allFields(info) : null, {
            channel,
            line: at,
            fragment,
          });
          if (cut) warn(file, at, BLOCK_WARNINGS.long(kind));
          if (info?.tier === 'module' && !info.off && read !== undefined && problem === undefined) {
            // The plain list goes along: it shows if the module's component fails.
            const use = { name: kind, line: at, values: componentValues(info.fields, read.values) };
            const html = channel === 'web' ? undefined : output?.drawn?.get(blockKey(use));
            if (channel === 'web') {
              nodes.splice(0, nodes.length, modulePlace(modules.push(use) - 1, [...nodes]));
            } else if (html !== undefined) {
              // The text part of an email keeps the list.
              const data = { shellPlain: [...nodes] as RootContent[] };
              nodes.splice(0, nodes.length, { type: 'html', value: html, data });
            }
          }
          parent.children.splice(index, 1, ...nodes);
          return [SKIP, index + nodes.length];
        }
        if (kind === 'contents') {
          const block = readContents(node.value);
          if (!block) {
            warn(file, lineOf(node), CONTENTS_UNAVAILABLE.warning);
            parent.children[index] = {
              type: 'html',
              value: `<p>${CONTENTS_UNAVAILABLE.notice}</p>`,
            };
            return;
          }
          // remarkContents fills it once every heading is in place.
          parent.children[index] = contentsPlaceholder(block, lineOf(node)) as never;
          return;
        }
        if (kind === 'recipe') {
          const block = readRecipe(node.value);
          if (!block || recipeIds.has(block.id)) {
            warn(
              file,
              lineOf(node),
              block ? duplicateRecipeWarning(block.id) : RECIPE_UNAVAILABLE.warning,
            );
            parent.children[index] = { type: 'html', value: `<p>${RECIPE_UNAVAILABLE.notice}</p>` };
            return;
          }
          recipeIds.add(block.id);
          if (channel === 'web' && enabled) recipes.push(recipeFact(block));
          const printable = output?.recipes?.includes(block.id) === true;
          const nodes = drawRecipe(block, {
            channel,
            enabled,
            line: lineOf(node),
            printUrl: printable ? new URL(printPath(block.id), output.postUrl).href : null,
          });
          parent.children.splice(index, 1, ...nodes);
          return [SKIP, index + nodes.length];
        }
        if (kind === 'event') {
          const block = readEvent(node.value);
          const repeated = block !== null && eventIds.has(block.id);
          const resolved = block === null || repeated ? null : resolveEvent(block, site);
          if (!block || repeated || !resolved?.fact) {
            warn(
              file,
              lineOf(node),
              block === null
                ? EVENT_UNAVAILABLE.warning
                : repeated
                  ? duplicateEventWarning(block.id)
                  : (resolved?.warning ?? EVENT_UNAVAILABLE.warning),
            );
            parent.children[index] = { type: 'html', value: `<p>${EVENT_UNAVAILABLE.notice}</p>` };
            return;
          }
          if (resolved.warning !== null) warn(file, lineOf(node), resolved.warning);
          eventIds.add(block.id);
          const { fact } = resolved;
          if (channel === 'web' && enabled) events.push(fact);
          const published = output?.events?.includes(fact.id) === true;
          const nodes = drawEvent(fact, {
            channel,
            enabled,
            site,
            calendarUrl: published ? new URL(calendarPath(fact.id), output.postUrl).href : null,
          });
          parent.children.splice(index, 1, ...nodes);
          return [SKIP, index + nodes.length];
        }
        if (kind === 'place') {
          const block = readPlace(node.value);
          const place = block === null ? null : findPlace(block.place, site.places);
          if (block === null || place === null) {
            warn(
              file,
              lineOf(node),
              block === null
                ? PLACE_UNAVAILABLE.warning
                : site.places.length === 0
                  ? noPlacesWarning
                  : unknownPlaceWarning(block.place, site.places),
            );
            parent.children[index] = { type: 'html', value: `<p>${PLACE_UNAVAILABLE.notice}</p>` };
            return;
          }
          const nodes = drawPlace(place, {
            channel,
            site,
            now: channel === 'web' || output?.now === undefined ? null : new Date(output.now),
          });
          parent.children.splice(index, 1, ...nodes);
          return [SKIP, index + nodes.length];
        }
        if (kind === 'compare') {
          const block = readCompare(node.value);
          if (!block) {
            warn(file, lineOf(node), COMPARE_UNAVAILABLE.warning);
            parent.children[index] = {
              type: 'html',
              value: `<p>${COMPARE_UNAVAILABLE.notice}</p>`,
            };
            return;
          }
          // The divider needs compare.js, which the page loads while Post blocks are on.
          if (channel === 'web' && enabled) front.shellCompare = true;
          const live = channel === 'feed' || output?.live === true;
          const nodes = drawCompare(block, {
            channel,
            line: lineOf(node),
            postUrl: live && output ? output.postUrl : null,
          });
          parent.children.splice(index, 1, ...nodes);
          return [SKIP, index + nodes.length];
        }
        if (kind === 'simulation') {
          const block = readSimulation(node.value);
          if (!block) {
            warn(file, lineOf(node), SIMULATION_UNAVAILABLE.warning);
            parent.children[index] = {
              type: 'html',
              value: `<p>${SIMULATION_UNAVAILABLE.notice}</p>`,
            };
            return;
          }
          const live = channel === 'feed' || output?.live === true;
          const nodes = drawSimulation(block, {
            channel,
            enabled,
            line: lineOf(node),
            index: simulations.length,
            postUrl: live && output ? output.postUrl : null,
          });
          if (channel === 'web' && enabled)
            simulations.push({ file: block.file, line: lineOf(node) });
          parent.children.splice(index, 1, ...nodes);
          return [SKIP, index + nodes.length];
        }
        if (isPhaseTwoKind(kind)) {
          const block = readBlock(kind, node.value);
          if (!block) {
            warn(file, lineOf(node), UNAVAILABLE[kind].warning);
            parent.children[index] = {
              type: 'html',
              value: `<p>${UNAVAILABLE[kind].notice}</p>`,
            };
            return;
          }
          const nodes = drawBlock(block, {
            channel,
            enabled,
            line: lineOf(node),
            fragment,
            stepperNumber: () => ++steppers,
          });
          parent.children.splice(index, 1, ...nodes);
          return [SKIP, index + nodes.length];
        }
        if (node.meta !== 'chart' && node.meta !== 'explorer') return;
        const chart = node.meta === 'chart' ? readChart(node.value) : readExplorer(node.value);
        if (!chart) {
          const message =
            node.meta === 'chart'
              ? 'This chart could not be drawn. Check the type, axis labels and description, then use two columns with up to 200 rows and numbers in the second column. Scatter plots need numbers in both columns.'
              : 'This explorer could not be drawn. Check the description, slider ranges and formulas.';
          warn(file, lineOf(node), message);
          parent.children[index] = {
            type: 'html',
            value: `<p>This ${node.meta} is unavailable.</p>`,
          };
          return;
        }
        if (channel === 'web') {
          if (enabled) charts.push(chart);
          parent.children[index] = {
            type: 'html',
            value: 'mode' in chart ? explorerHtml(chart, enabled) : chartHtml(chart, enabled),
          };
          return;
        }
        const chartOutput = output ?? { postUrl: '' };
        const lines =
          'mode' in chart
            ? [
                chart.description,
                ...chart.sliders.map((s) => s.label + ' = ' + String(s.start)),
                ...chart.formulas.map((row) => row.label + ' = ' + row.formula),
              ]
            : [
                chart.description,
                [chart.x, chart.y].join(' | '),
                ...chartRows(chart).map((row) => row.join(' | ')),
              ];
        let html = still(chart, chartOutput, channel === 'email');
        if ('mode' in chart && chartOutput.charts?.has(JSON.stringify(chart))) {
          const link = 'Open the interactive version on the web';
          lines.push(link + ' (' + chartOutput.postUrl + ')');
          html += `<p><a href="${escape(chartOutput.postUrl)}">${link}</a></p>`;
        }
        parent.children[index] = {
          type: 'html',
          value: html,
          data: { shellText: lines.join('\n') },
        };
      });
      if (channel === 'web') front.shellCharts = charts;
      // Their CSS loads only on the pages that use them.
      if (channel === 'web' && used.size > 0) front.shellBlocks = [...used].sort();
      // The loader writes their calendar files and JSON-LD, and rebuilds once each ends.
      if (events.length > 0) front.shellEvents = events;
      // ProseBody draws them with their modules' components.
      if (modules.length > 0) front.shellModuleBlocks = modules;
      // The loader reads their files, and each build fills in the frames' addresses.
      if (simulations.length > 0) front.shellSimulations = simulations;
      if (recipes.length > 0) {
        // Recipe.js scales them; the loader builds their print pages and JSON-LD.
        front.shellRecipes = recipes;
        tree.children.unshift(jumpLinks(recipes));
      }
    };
  };
}

declare module 'mdast' {
  interface HtmlData {
    shellText?: string;
    /** What a module's block says in the text part of an email. */
    shellPlain?: RootContent[];
  }
}
