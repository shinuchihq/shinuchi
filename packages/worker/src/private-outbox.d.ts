// The site's .shell/private-outbox.js, which Wrangler's alias resolves at deploy (§13.2).
declare module '@shinuchi/private-outbox' {
  const outbox: unknown;
  export default outbox;
}
