/** A project's extra seats, and how many of them nobody uses. */
export interface SeatsHeld {
  id: string;
  extraSeats: number;
  free: number;
}

/**
 * The projects whose extra seats go down, with their new number, when the company holds more than it paid for (D-233).
 * Seats nobody uses go first, in the order given; only then ones in use.
 */
export function keepPaid(projects: readonly SeatsHeld[], paid: number): { id: string; from: number; to: number }[] {
  const held = projects.reduce((sum, p) => sum + p.extraSeats, 0);
  const take = (over: number, from: readonly number[]): number[] => {
    let left = over;
    return from.map((available) => {
      const taken = Math.min(left, available);
      left -= taken;
      return taken;
    });
  };
  const over = Math.max(0, held - paid);
  const unused = take(over, projects.map((p) => Math.min(p.extraSeats, Math.max(0, p.free))));
  const used = take(over - unused.reduce((a, b) => a + b, 0), projects.map((p, i) => p.extraSeats - unused[i]!));
  return projects.map((p, i) => ({ id: p.id, from: p.extraSeats, to: p.extraSeats - unused[i]! - used[i]! })).filter((p) => p.to < p.from);
}
