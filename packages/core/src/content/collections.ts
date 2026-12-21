// The four collections (Build tab, Content loading; tags from CP-0009). A site's src/content.config.ts is one line:
// `export { collections } from '@shinuchi/core/content';`
import { defineCollection } from 'astro/content/config';
import { shellLoader, type CollectionName } from './loader.js';
import { authorSchema, pageSchema, postSchema, tagSchema } from './schemas.js';

// Annotated, because the inferred schema types reach into zod internals that a published
// declaration file cannot name. Routes read entries through getPosts() and friends, which are typed.
export const collections: Record<CollectionName, ReturnType<typeof defineCollection>> = {
  posts: defineCollection({ loader: shellLoader('posts'), schema: postSchema }),
  pages: defineCollection({ loader: shellLoader('pages'), schema: pageSchema }),
  authors: defineCollection({ loader: shellLoader('authors'), schema: authorSchema }),
  tags: defineCollection({ loader: shellLoader('tags'), schema: tagSchema }),
};
