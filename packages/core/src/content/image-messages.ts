// The body-image messages (Build tab, Build errors and warnings). The loader prints them after the
// file and line; the CMS preview shows the same words before the writer saves (Writer and CMS tab,
// Preview pane).
export const IMAGE_MESSAGES = {
  noAlt: (): string => 'an image has no description (alt text). Describe it in a sentence',
  external: (src: string): string =>
    `the image ${src} is on another site, so it shows as a link. Upload it instead`,
  unsupported: (src: string): string =>
    `${src} is not a supported image. Use WebP, JPEG, PNG, AVIF, GIF or SVG`,
  besidePage: (src: string): string =>
    `${src} is beside a page. Upload page images under Media and use their /media/ address`,
  outside: (src: string): string =>
    `the image ${src} is outside the posts folder. Upload it beside the post`,
  missing: (src: string): string => `the image ${src} is missing. Upload it again or remove it`,
} as const;
