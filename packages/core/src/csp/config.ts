// The site CSP and the _headers text (Build tab, Redirects, headers and the content security
// policies; §15.1). Astro writes the policy into a <meta> element on every page; frame-ancestors
// cannot be set there, so _headers adds it.
import type { AstroUserConfig } from 'astro';
import type { ShellModule } from '../types.js';

type CspOptions = Exclude<NonNullable<NonNullable<AstroUserConfig['security']>['csp']>, boolean>;
type Directive = NonNullable<CspOptions['directives']>[number];

export interface ModuleOrigins {
  script: string[];
  frame: string[];
  connect: string[];
  img: string[];
}

export function originsOf(modules: readonly ShellModule[]): ModuleOrigins {
  const out: ModuleOrigins = { script: [], frame: [], connect: [], img: [] };
  for (const module of modules) {
    out.script.push(...(module.origins?.script ?? []));
    out.frame.push(...(module.origins?.frame ?? []));
    out.connect.push(...(module.origins?.connect ?? []));
    out.img.push(...(module.origins?.img ?? []));
  }
  return out;
}

const list = (origins: readonly string[]): string =>
  origins.length ? ` ${[...new Set(origins)].join(' ')}` : '';

export function cspConfig(o: ModuleOrigins, frameOrigins: readonly string[]) {
  const frames = [...new Set([...frameOrigins, ...o.frame])];
  return {
    algorithm: 'SHA-256' as const,
    directives: [
      "default-src 'self'",
      `img-src 'self' data:${list(o.img)}`,
      "font-src 'self'",
      `connect-src 'self'${list(o.connect)}`,
      `frame-src ${frames.length ? frames.join(' ') : "'none'"}`,
      "media-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      'upgrade-insecure-requests',
    ] as Directive[],
    scriptDirective: { resources: ["'self'", ...o.script] },
    styleDirective: {
      resources: ["'self'", { resource: "'unsafe-inline'", kind: 'attribute' as const }],
    },
  };
}

/** `_headers`, exactly, for a site with no modules (Build tab). */
export const HEADERS = `/*
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Content-Security-Policy: frame-ancestors 'none'

/_astro/*
  Cache-Control: public, max-age=31536000, immutable

/media/*
  Content-Security-Policy: default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; font-src 'self'; sandbox

/_astro/*.svg
  Content-Security-Policy: default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self'; sandbox

/_shell/*
  X-Robots-Tag: noindex
  Cache-Control: no-cache

/admin/*
  ! Cross-Origin-Opener-Policy
  ! Content-Security-Policy
  Cross-Origin-Opener-Policy: same-origin-allow-popups
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://avatars.githubusercontent.com https://raw.githubusercontent.com; media-src 'self' blob:; font-src 'self' https://cdn.jsdelivr.net/fontsource/; connect-src 'self' blob: data: https://api.github.com https://www.githubstatus.com; frame-src 'self' blob:; worker-src 'self' blob:; manifest-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'
  Cache-Control: no-cache
  X-Robots-Tag: noindex
`;

/**
 * The sealed frame's rule (CP-0007, phase 4; §15.1): its own policy in place of the site's, which
 * makes the browser treat the document as a stranger, framed or opened by itself.
 */
export const FRAME_HEADERS = `/_shell/frames/*
  ! Content-Security-Policy
  Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; webrtc 'block'
  X-DNS-Prefetch-Control: off
`;

/** `_headers` for this build: the frame's rule comes after the machine files', only with a frame. */
export function headersText(frames: boolean): string {
  return frames ? HEADERS.replace('\n/admin/*\n', () => `\n${FRAME_HEADERS}\n/admin/*\n`) : HEADERS;
}

/**
 * A page with a sealed frame allows frames from the site itself (entry.astro). Astro adds 'self' to
 * the site-wide directive and leaves its 'none' beside it, which browsers ignore but warn about.
 */
export function allowFrames(html: string): string {
  const policy = /<meta http-equiv="content-security-policy" content="[^"]*"/i;
  const out = html.replace(policy, (meta) =>
    meta.replace(/frame-src (?:'none' )?([^;"]*'self')/, 'frame-src $1'),
  );
  if (!/frame-src [^;"]*'self'/.test(policy.exec(out)?.[0] ?? ''))
    throw new Error('A page with a simulation has no policy that allows its frame');
  return out;
}
