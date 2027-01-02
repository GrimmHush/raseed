import { newId } from '../auth/deviceId';

/** When a count was made: by this device's clock as it was typed, or the true time written on the paper it is typed from. */
export interface CountedWhen { at: number; onPaper: boolean }
/**
 * `version` is the line as the person saw it when they began to type: what arrives under a draft later does not change what
 * it may replace.
 */
export interface Draft extends CountedWhen { text: string; version: number }
/** One count as it was sent, or is about to be. */
export interface Entry { lineId: string; version: number; countedQty: string | null; typed: Draft }
/** `half`: it was still being typed, so it may be half a number. `sent`: it had no answer yet, so it may have been saved. */
export interface KeptCounts { drafts: Record<string, Draft & { half?: boolean }>; sent: Entry[] }

/**
 * The counts of one open sheet that the server does not have yet (D-246): a phone may drop the page while they wait for a
 * signal. One localStorage key per user, count and open sheet, so that two tabs never share counts. They stay after a session
 * that ends by itself, as the outbox does, for that user alone; the user's own Log out asks, then removes them.
 */
const PREFIX = 'raseed.count.';
/** Whether a user's sheet of a stock count is typed in from paper, one key per user and count: see `paper`. */
const PAPER = 'raseed.paper.';
const under = (userId: string, countId?: string) => `${PREFIX}${userId}.${countId === undefined ? '' : `${countId}.`}`;

const NOTHING: KeptCounts = { drafts: {}, sent: [] };
/** How long a sheet waits for a page that is just going (a reload) to let go of its counts. */
const GOING_MS = 500;

/** Blocked storage holds nothing. */
function quietly<T>(work: () => T, otherwise: T): T {
  try {
    return work();
  } catch {
    return otherwise;
  }
}

function keys(prefix: string): string[] {
  return quietly(() => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key): key is string => key !== null && key.startsWith(prefix)), []);
}
const remove = (key: string) => quietly(() => localStorage.removeItem(key), undefined);

const isDraft = (d: Partial<Draft> | null | undefined): d is Draft =>
  typeof d?.text === 'string' && typeof d.onPaper === 'boolean' && Number.isInteger(d.version) && !Number.isNaN(new Date(d.at ?? NaN).getTime());

/** Only what is whole: anything else in there was not written by this. */
function read(key: string): KeptCounts {
  return quietly(() => {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<KeptCounts> | null;
    return {
      drafts: Object.fromEntries(Object.entries(kept?.drafts ?? {}).filter(([, draft]) => isDraft(draft))),
      sent: (kept?.sent ?? []).filter((e) => typeof e.lineId === 'string' && Number.isInteger(e.version) && (e.countedQty === null || typeof e.countedQty === 'string') && isDraft(e.typed)),
    };
  }, NOTHING);
}

/** Whether they are kept. What does not fit takes the older ones with it: those would come back in place of a correction. */
function write(key: string, kept: KeptCounts): boolean {
  if (Object.keys(kept.drafts).length === 0) {
    remove(key);
    return true;
  }
  const text = JSON.stringify(kept);
  const put = () => quietly(() => { localStorage.setItem(key, text); return true; }, false);
  if (put()) return true;
  remove(key);
  return put();
}

/** The counts of these keys together: of two for one line, the one typed last. */
function together(all: readonly string[]): KeptCounts {
  return all.map(read).reduce((sum, { drafts, sent }) => ({
    drafts: { ...sum.drafts, ...Object.fromEntries(Object.entries(drafts).filter(([id, { at }]) => !(sum.drafts[id] && sum.drafts[id].at > at))) },
    sent: [...sum.sent, ...sent],
  }), NOTHING);
}

/** One and the same count, also after it was kept and read again. */
export const sameCount = (a: Draft, b: Draft): boolean => a.text === b.text && a.at === b.at;

interface Held { /** Whether it was free; waits for it unless a limit was given. */ got: Promise<boolean>; letGo: () => void }

/** An open sheet holds its key, and the browser lets go of it when the page is dropped: counts nobody holds are to be taken over. */
function hold(key: string, waitMs?: number): Held {
  let letGo = (): void => undefined;
  const until = new Promise<void>((resolve) => { letGo = resolve; });
  // Only on a page that is not secure: then every sheet takes over what it finds.
  if (!navigator.locks) return { got: Promise.resolve(true), letGo };
  const got = new Promise<boolean>((resolve) => {
    const giveUp = new AbortController();
    const timer = waitMs === undefined ? undefined : setTimeout(() => giveUp.abort(), waitMs);
    navigator.locks.request(key, { signal: giveUp.signal }, () => {
      clearTimeout(timer);
      resolve(true);
      return until;
    }).catch(() => resolve(false));
  });
  return { got, letGo };
}

/**
 * What a sheet keeps its counts under, with those it took over. `held`: the key's lock, which goes over to the sheet as it is;
 * let go and asked for again, another tab could get it in between. `from` is where they still are, when there was no room to
 * keep them under the new key too.
 */
export interface OwnCounts { key: string; kept: KeptCounts; held?: Held; from?: string[] }

/** The stock counts that a user has counts of here. */
const countsOf = (userId: string): string[] => [...new Set(keys(under(userId)).map((key) => key.slice(under(userId).length).split('.')[0]!))];
const of = (userId: string, countId: string): KeptCounts => together(keys(under(userId, countId)));

const ownKey = (userId: string, countId: string) => `${under(userId, countId)}${newId()}`;

/** One after another: a claim given up half way would take the counts with it. */
let claims: Promise<unknown> = Promise.resolve();

/**
 * Takes over the counts that dropped pages left of this stock count; those of a sheet open in another tab stay with it.
 * Null when they are not `wanted` any more: then nothing moved.
 */
function claim(userId: string, countId: string, wanted: () => boolean): Promise<OwnCounts | null> {
  const run = async (): Promise<OwnCounts | null> => {
    const found = keys(under(userId, countId));
    const all = wanted() ? await Promise.all(found.map(async (key) => { const held = hold(key, GOING_MS); return { key, held, got: await held.got }; })) : [];
    const mine = all.filter(({ got }) => got).map(({ key }) => key);
    const key = ownKey(userId, countId);
    const held = hold(key);
    await held.got;
    const own: OwnCounts | null = wanted() ? { key, kept: together(mine), held } : null;
    if (!own) held.letGo();
    else if (write(key, own.kept)) mine.forEach(remove);
    else own.from = mine;
    all.forEach((other) => other.held.letGo());
    return own;
  };
  const next = claims.then(run);
  claims = next.catch(() => undefined);
  return next;
}

/** `at`: when the paper was counted, null while that is not given. `on`: the day it was said, in the company's zone. */
export interface Paper { at: number | null; on: string }
const isPaper = (kept: Partial<Paper> | null): kept is Paper =>
  typeof kept?.on === 'string' && (kept.at === null || (typeof kept.at === 'number' && !Number.isNaN(new Date(kept.at).getTime())));

export const keptCounts = {
  /** At once when nothing was left of this stock count; null when something is to be claimed. */
  start: (userId: string, countId: string): OwnCounts | null =>
    (keys(under(userId, countId)).length > 0 ? null : { key: ownKey(userId, countId), kept: NOTHING }),
  claim,
  hold,
  /** What the sheet has now, in place of what was kept before. */
  write: ({ key, from }: OwnCounts, kept: KeptCounts): boolean => {
    from?.forEach(remove);
    return write(key, kept);
  },
  /** Whether a key still has counts: a page that took them over removed it. */
  has: (key: string): boolean => quietly(() => localStorage.getItem(key) !== null, false),
  /** All that is kept of a stock count, whoever holds it. */
  of,
  countsOf,
  /** Lets go of these lines alone. */
  forget: (userId: string, countId: string, lineIds: readonly string[]): void => keys(under(userId, countId)).forEach((key) => {
    const { drafts, sent } = read(key);
    write(key, { drafts: Object.fromEntries(Object.entries(drafts).filter(([id]) => !lineIds.includes(id))), sent });
  }),
  /** How many counted items a user has here that the server does not have: one that is unsaved in two tabs is one. */
  total: (userId: string): number => countsOf(userId).reduce((sum, countId) => sum + Object.keys(of(userId, countId).drafts).length, 0),
  /** The paper sheet that was being typed in when this stock count was last open here. */
  paper: (userId: string, countId: string): Paper | null => quietly(() => {
    const kept = JSON.parse(localStorage.getItem(`${PAPER}${userId}.${countId}`) ?? 'null') as Partial<Paper> | null;
    return isPaper(kept) ? kept : null;
  }, null),
  setPaper: (userId: string, countId: string, paper: Paper | null): void => {
    const key = `${PAPER}${userId}.${countId}`;
    if (paper) quietly(() => localStorage.setItem(key, JSON.stringify(paper)), undefined);
    else remove(key);
  },
  /** With the paper sheet they were typed in from. */
  drop: (userId: string, countId?: string): void => {
    keys(under(userId, countId)).forEach(remove);
    if (countId === undefined) keys(`${PAPER}${userId}.`).forEach(remove);
    else remove(`${PAPER}${userId}.${countId}`);
  },
};
