/**
 * The server's clock as this page knows it (D-243). A count is dated by the server, so the screen has to say when it was
 * made in the server's time: a save may be half a minute on its way, and this device's clock may be wrong.
 *
 * Every answer with a `serverTime` was written between its request's sending and its arrival, so each one narrows how far
 * the two clocks can be apart. One that contradicts the others means that this device's clock was set, and starts anew.
 */
let apart: { from: number; to: number } | null = null;

/** Runs `ask` and learns from the time its answer carries. */
export async function timed<T extends { serverTime: string }>(ask: () => Promise<T>): Promise<T> {
  const sent = Date.now();
  const answer = await ask();
  const server = Date.parse(answer.serverTime);
  const seen = { from: server - Date.now(), to: server - sent };
  const both = apart && { from: Math.max(apart.from, seen.from), to: Math.min(apart.to, seen.to) };
  apart = both && both.from <= both.to ? both : seen;
  return answer;
}

/** A moment of this device's clock in the server's time. */
export const toServer = (at: number): number => (apart ? Math.round(at + (apart.from + apart.to) / 2) : at);
/** A true moment (the time on a paper sheet) as this device's clock had it. */
export const toDevice = (at: number): number => at - (toServer(0));
