// What the Changes page says about each thing, and asks before an undo (CP-0028, The words).
import { IMAGE, type Clash, type Entry, type Plan } from './changes-plan.js';

const NOUN: Record<Entry['kind'], string> = {
  post: 'post',
  page: 'page',
  author: 'author',
  tag: 'tag',
  block: 'block',
  picture: 'picture',
  settings: 'settings',
  entry: 'entry',
  other: 'file',
};

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${String(n)} ${n === 1 ? one : many}`;
const nounOf = (entry: Entry): string =>
  entry.kind === 'picture' && !IMAGE.test(entry.name) ? 'file' : NOUN[entry.kind];
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A settings screen goes by its name; anything else by its title, in quotes. */
export const nameOf = (entry: Entry): string =>
  entry.kind !== 'settings'
    ? `“${entry.title}”`
    : entry.name === 'design'
      ? 'Design'
      : `Site settings → ${entry.title}`;

const FEW = 3;
/** “A”, “B” and 4 more. */
function names(entries: readonly Entry[]): string {
  const all = entries.map(nameOf);
  const shown =
    all.length > FEW + 1 ? [...all.slice(0, FEW), `${String(all.length - FEW)} more`] : all;
  return shown.length < 2
    ? (shown[0] ?? '')
    : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1) ?? ''}`;
}

/** The settings of a site have no older version when their file is new: the undo is the default. */
const isDelete = (entry: Entry): boolean => entry.state === 'new' && entry.kind !== 'settings';

export const actionOf = (entry: Entry): 'Undo' | 'Delete' => (isDelete(entry) ? 'Delete' : 'Undo');

/** The line under its title: what it is, what happened to it, when, and who did it. */
export function metaOf(entry: Entry, ago: string | null): string {
  const draft = entry.draft ? 'draft' : nounOf(entry);
  const by = entry.by === null ? '' : ` by ${entry.by}`;
  const when = `${by}${ago === null ? '' : ` ${ago}`}`;
  if (entry.kind === 'settings') return `Changed${when}`;
  if (entry.state === 'new') return `New ${draft}, saved${when}`;
  if (entry.state === 'deleted') return `${capital(draft)}, deleted${when}`;
  if (entry.was !== null) return `${capital(draft)}, address changed${when}`;
  if (!entry.draft && entry.saved?.draft === true)
    return `${capital(draft)}, turned into a draft${when}`;
  return `${capital(draft)}, changed${when}`;
}

const OFF = 'your site can’t be published without';
const BOTH = 'your site can’t be published with both';

/** Why another thing goes along. */
function because({ user, needed, why }: Clash, chosen: Entry): string {
  const [by, it] = [nameOf(user), nameOf(needed)];
  const other = user === chosen ? it : by;
  switch (why) {
    case 'copy':
      return `${other} has the same ID as this post, and ${BOTH}.`;
    case 'address':
      return `${other} has the same address as this ${nounOf(chosen)}, and ${BOTH}.`;
    case 'hidden':
      return user === chosen
        ? `One of these redirects starts at the address of ${it}, and ${BOTH}.`
        : `${by} has a rule for the address of ${needed === chosen ? 'this' : it}, and ${BOTH}.`;
    case 'redirect':
      return user === chosen
        ? `One of these redirects leads to ${it}, and ${OFF} it.`
        : `${by} sends readers to ${needed === chosen ? 'this' : it}, and ${OFF} it.`;
    case 'picture':
      return user === chosen
        ? `It shows ${it}, which has been deleted, and ${OFF} it.`
        : `${by} shows ${needed === chosen ? 'this picture' : it}, and ${OFF} it.`;
    default:
      if (user === chosen && user.kind !== 'settings')
        return `Its author, ${it}, has been deleted, and ${OFF} one.`;
      if (user.kind === 'settings')
        return `${by} names ${needed === chosen ? 'this author' : it} as the main author, and ${OFF} one.`;
      return `${by} is by ${needed === chosen ? 'this author' : it}, and ${OFF} one.`;
  }
}

function missingSaid(missing: readonly Clash[], chosen: Entry): string[] {
  const users = missing.filter((c) => c.needed === chosen).map((c) => c.user);
  const needed = missing.filter((c) => c.needed !== chosen);
  return [
    ...(users.length === 0
      ? []
      : [`${names(users)} ${users.length === 1 ? 'uses' : 'use'} this. It will be missing there.`]),
    ...needed.map(({ user, needed: gone }) =>
      user === chosen
        ? `It uses ${nameOf(gone)}, which has been deleted. It will be missing there.`
        : `${nameOf(user)} uses ${nameOf(gone)}. It will be missing there.`,
    ),
  ];
}

export interface Question {
  title: string;
  body: string[];
  go: string;
  cancel: string;
}

/** What to ask before undoing one thing, or null for a deleted one that only comes back. */
export function questionFor(chosen: Entry, plan: Plan): Question | null {
  const count = plan.undo.length;
  const more = [
    ...plan.together.map((clash) => because(clash, chosen)),
    ...missingSaid(plan.missing, chosen),
  ];
  if (chosen.state === 'deleted' && more.length === 0) return null;
  const noun = nounOf(chosen);
  const body: string[] = [];
  let title: string;
  let [go, cancel] = ['Undo', 'Keep my changes'];
  if (isDelete(chosen)) {
    title = `Delete ${nameOf(chosen)}?`;
    body.push('It has never been published, so there is no older version to go back to.');
    [go, cancel] = ['Delete', 'Keep it'];
  } else if (chosen.state === 'deleted') {
    title = `Bring back ${nameOf(chosen)}?`;
    cancel = 'Leave it deleted';
  } else {
    title = `Undo your changes to ${nameOf(chosen)}?`;
    const it = chosen.kind === 'settings' ? 'It goes' : `The ${noun} goes`;
    body.push(
      `${it} back to how it is on your site now. Everything you saved in it since you last published goes away${
        chosen.kind === 'settings' && chosen.name === 'design' ? ', new looks too' : ''
      }. Your site doesn’t change.`,
    );
  }
  body.push(...more);
  if (count > 1) {
    const all = count === 2 ? 'both' : `all ${String(count)}`;
    body.push(`Undo ${all}?`);
    [go, cancel] = [`Undo ${all}`, `Keep ${all}`];
  }
  return { title, body, go, cancel };
}

/** What to ask before undoing everything readers would see. */
export function questionForAll(
  undo: readonly Entry[],
  stay: readonly Entry[],
  rest: { drafts: number; files: boolean },
): Question {
  const gone = undo.filter(isDelete);
  const kinds = [...new Set(gone.map(nounOf))].map((noun) => {
    const of = gone.filter((e) => nounOf(e) === noun);
    return `${String(of.length)} new ${of.length === 1 ? noun : noun.replace(/y$/, 'ie') + 's'}, ${names(of)}`;
  });
  const body = ['Everything goes back to how it is on your site now.'];
  if (kinds.length > 0) body.push(`This deletes ${kinds.join('; ')}.`);
  if (rest.drafts > 0)
    body.push(rest.drafts === 1 ? 'Your draft stays as it is.' : 'Your drafts stay as they are.');
  if (stay.length > 0)
    body.push(
      `${names(stay)} ${stay.length === 1 ? 'stays' : 'stay'} too, because a draft needs ${stay.length === 1 ? 'it' : 'them'}.`,
    );
  if (rest.files) body.push('The files changed on GitHub stay too.');
  const count = plural(undo.length, 'change');
  return {
    title: `Undo all ${count}?`,
    body,
    go: 'Undo all',
    cancel: 'Keep my changes',
  };
}

/** What the page says once it is done. */
export function doneText(undone: readonly Entry[]): string {
  const [only] = undone;
  if (only === undefined || undone.length > 1)
    return `Undone: ${names(undone)}. Your site hasn’t changed.`;
  if (isDelete(only)) return `Deleted. ${nameOf(only)} had never been published.`;
  return only.state === 'deleted'
    ? `Undone. ${nameOf(only)} is back.`
    : `Undone. ${nameOf(only)} is as it is on your site.`;
}

/** The commit's message, which GitHub shows in the repository's history. */
export function messageFor(undone: readonly Entry[]): string {
  const [only] = undone;
  if (only === undefined || undone.length > 1)
    return `Undo ${plural(undone.length, 'unpublished change')}`;
  if (isDelete(only)) return `Delete ${nameOf(only)}, never published`;
  return only.state === 'deleted'
    ? `Bring back ${nameOf(only)}`
    : `Undo the unpublished changes to ${nameOf(only)}`;
}
