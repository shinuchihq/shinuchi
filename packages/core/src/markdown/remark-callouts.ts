// remarkCallouts (Build tab, Markdown pipeline, remark step 4). A top-level quote whose first line
// is [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION], in any case, becomes a
// `shell-callout` element with that kind, rendered later by the Callout component.
import type { Blockquote, Root } from 'mdast';

const CALLOUT_TITLES = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
} as const;

type CalloutKind = keyof typeof CALLOUT_TITLES;

const MARKER = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\r?\n|$)/i;

export function remarkCallouts() {
  return (tree: Root): void => {
    for (const node of tree.children) {
      if (node.type === 'blockquote') toCallout(node);
    }
  };
}

function toCallout(quote: Blockquote): void {
  const first = quote.children[0];
  if (first?.type !== 'paragraph') return;
  const text = first.children[0];
  if (text?.type !== 'text') return;
  const match = MARKER.exec(text.value);
  if (!match?.[1]) return;
  const kind = match[1].toLowerCase() as CalloutKind;
  text.value = text.value.slice(match[0].length);
  if (text.value === '') first.children.shift();
  // A soft line break after the marker leaves a leading break node in some parses.
  if (first.children[0]?.type === 'break') first.children.shift();
  if (first.children.length === 0) quote.children.shift();
  quote.data = {
    ...quote.data,
    hName: 'shell-callout',
    hProperties: { dataKind: kind, dataTitle: CALLOUT_TITLES[kind] },
  };
}
