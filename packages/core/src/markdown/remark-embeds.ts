// remarkEmbeds (Build tab, Markdown pipeline, remark step 5). A top-level paragraph whose only
// content is one link to YouTube or Vimeo becomes a `shell-embed` element, rendered later by the
// EmbedCard component.
import type { Root, RootContent } from 'mdast';
import { lineOf } from './shared.js';

const YOUTUBE: readonly RegExp[] = [
  /^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#]*&)?v=([A-Za-z0-9_-]{11})(?:[&#].*)?$/,
  /^https:\/\/youtu\.be\/([A-Za-z0-9_-]{11})(?:[?#].*)?$/,
  /^https:\/\/(?:www\.)?youtube\.com\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:[?#].*)?$/,
  /^https:\/\/(?:www\.)?youtube-nocookie\.com\/embed\/([A-Za-z0-9_-]{11})(?:[?#].*)?$/,
];
const VIMEO: readonly RegExp[] = [
  /^https:\/\/(?:www\.)?vimeo\.com\/(\d+)(?:[/?#].*)?$/,
  /^https:\/\/player\.vimeo\.com\/video\/(\d+)(?:[/?#].*)?$/,
];

export interface EmbedTarget {
  provider: 'youtube' | 'vimeo';
  id: string;
}

export function embedTarget(url: string): EmbedTarget | null {
  for (const pattern of YOUTUBE) {
    const id = pattern.exec(url)?.[1];
    if (id) return { provider: 'youtube', id };
  }
  for (const pattern of VIMEO) {
    const id = pattern.exec(url)?.[1];
    if (id) return { provider: 'vimeo', id };
  }
  return null;
}

export function remarkEmbeds() {
  return (tree: Root): void => {
    tree.children = tree.children.map((node): RootContent => {
      if (node.type !== 'paragraph') return node;
      const content = node.children.filter(
        (child) => !(child.type === 'text' && child.value.trim() === ''),
      );
      const link = content[0];
      if (content.length !== 1 || link?.type !== 'link') return node;
      const target = embedTarget(link.url);
      if (!target) return node;
      return {
        type: 'shellEmbed',
        data: {
          hName: 'shell-embed',
          hProperties: {
            dataProvider: target.provider,
            dataVideoId: target.id,
            dataUrl: link.url,
            dataLine: lineOf(node),
          },
        },
        ...(node.position ? { position: node.position } : {}),
      } as unknown as RootContent;
    });
  };
}
