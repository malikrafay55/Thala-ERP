// Drops a read that started before the last change shown on screen (review loop 2 #8). A minute's
// poll can be in flight when a step returns; its answer, from before the step, would put the old
// row back for a moment and a tap on it would meet "Someone already updated". No imports, so
// tests/format.mjs checks it directly.
export function freshness() {
  let edits = 0;
  return {
    /** A change was shown on screen. */
    mark() {
      edits += 1;
    },
    /** Call when a read starts; the answer is true while no change was shown since. */
    start() {
      const at = edits;
      return () => at === edits;
    },
  };
}
