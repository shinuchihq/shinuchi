// When the site must next rebuild (§8.3, §12.5; CP-0007): the build records it as nextScheduledAt,
// and the Worker's dispatcher asks for a build once it has passed.

interface Entry {
  live: boolean;
  shell: { events: readonly { end: string }[] };
}

/**
 * The earlier of the next scheduled post and the end of the next coming event on a live post or
 * page, so its card then says it has passed. An end equal to now has passed. A draft's or a
 * scheduled post's event never brings the rebuild forward on its own: its post's own time does.
 */
export function nextRebuild(
  posts: readonly (Entry & { scheduled: boolean; shell: { date: Date } })[],
  pages: readonly Entry[],
  now: Date,
): Date | null {
  const times = [
    ...posts.filter((p) => p.scheduled).map((p) => p.shell.date.getTime()),
    ...[...posts, ...pages]
      .filter((entry) => entry.live)
      .flatMap((entry) => entry.shell.events.map((event) => Date.parse(event.end)))
      .filter((end) => end > now.getTime()),
  ];
  return times.length === 0 ? null : new Date(Math.min(...times));
}
