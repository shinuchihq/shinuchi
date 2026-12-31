// CP-0007, phase 3: the parts of a stored body that depend on when the page is built. A post's
// body is rendered once and reused across builds, so its event and place cards mark what changes
// with time, and each build of the page settles them against its own clock:
//   data-shell-until="<UTC>"  the element is removed once that time has come;
//   data-shell-after="<UTC>"  the element, drawn hidden, is shown from that time and removed before.
// Only core draws these attributes (event.ts, place.ts), always as the element's last attribute,
// and none of those elements nests another of its own tag.

const UNTIL = /<(div|li|p)((?: [a-z-]+="[^"]*")*) data-shell-until="([^"]+)">([\s\S]*?)<\/\1>/g;
const AFTER = /<p((?: [a-z-]+="[^"]*")*) hidden data-shell-after="([^"]+)">([\s\S]*?)<\/p>/g;

const passed = (at: string, now: Date): boolean => {
  const time = Date.parse(at);
  return Number.isFinite(time) && time <= now.getTime();
};

export function settle(html: string, now: Date): string {
  return html
    .replace(UNTIL, (_all, tag: string, attrs: string, at: string, inner: string) =>
      passed(at, now) ? '' : `<${tag}${attrs}>${settle(inner, now)}</${tag}>`,
    )
    .replace(AFTER, (_all, attrs: string, at: string, inner: string) =>
      passed(at, now) ? `<p${attrs}>${inner}</p>` : '',
    );
}
