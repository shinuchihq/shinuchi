// The blocks in the Body's Insert menu (CP-0007, CP-0008; Writer and CMS tab, Admin page). Apart from
// the preview, so a preview that can't start leaves a post's blocks editable. componentIds in
// ../config.ts lists the same IDs for editor_components; cms.test.ts holds the two together.
import type { BlockInfo } from '../../markdown/block-file.js';
import { blockComponents, fileBlockComponent } from './block-components.js';
import { chartComponent } from './chart.js';
import { explorerComponent } from './explorer-component.js';

type Component =
  | typeof chartComponent
  | typeof explorerComponent
  | (typeof blockComponents)[number]
  | ReturnType<typeof fileBlockComponent>;

/** Core's blocks, then one for each block file the site has. */
export const insertBlocks = (kinds: readonly BlockInfo[]): Component[] => [
  chartComponent,
  explorerComponent,
  ...blockComponents,
  ...kinds.map(fileBlockComponent),
];

export function register(
  CMS: { registerEditorComponent(component: Component): void },
  kinds: readonly BlockInfo[] = [],
): void {
  for (const component of insertBlocks(kinds)) CMS.registerEditorComponent(component);
}
