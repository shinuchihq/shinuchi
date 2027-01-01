// The CMS preview's Markdown step in a Web Worker (Writer and CMS tab, Preview pane), so the editor
// never waits for Shiki or KaTeX. This file stays small and starts listening at once; the Markdown
// code loads on the first body. It then says it is ready, and the editor sends nothing before that,
// because a browser may hand a module worker messages before its code has run, and drop them (the
// likely cause of Safari losing the first version's set-up message, 14 Nov 2026). Every request
// carries the pipeline's options, so no set-up message can be lost.
import type { PipelineOptions } from '../../markdown/pipeline.js';
import type { RenderBody } from '../preview/markdown.js';
import type { BodyResult } from '../preview/types.js';

interface Request {
  id: number;
  markdown: string;
  translation?: unknown;
  options: PipelineOptions;
}
type Answer = { ready: true } | { id: number; result?: BodyResult; error?: string };
interface WorkerScope {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: Answer): void;
}

const scope = self as unknown as WorkerScope;
let started: Promise<RenderBody> | undefined;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

scope.onmessage = (event) => {
  const { id, markdown, translation, options } = event.data;
  void (async () => {
    let render: RenderBody;
    try {
      started ??= import('../preview/markdown.js').then((m) => m.previewMarkdown(options));
      render = await started;
    } catch (error) {
      started = undefined; // tried again with the next body
      scope.postMessage({ id, error: message(error) });
      return;
    }
    try {
      scope.postMessage({ id, result: await render(markdown, translation) });
    } catch (error) {
      scope.postMessage({ id, error: message(error) });
    }
  })();
};

scope.postMessage({ ready: true });
