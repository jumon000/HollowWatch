/** Injected bugs for the blind test run (docs/bugs.md). Default: none. The e2e harness never reads this.
 *  The active bug lives in memory only: set by the signed lab hooks (src/lab) or, for local work, by BUGS in .env. */
let current = new Set((process.env.BUGS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
export const setBugs = (ids: string[]) => {
  current = new Set(ids);
};
export const bug = (id: string): boolean => current.has(id);
export const activeBugs = (): string[] => [...current];

/** Bugs whose code runs in the browser. They reach it as opaque codes inside the normal sign-in response. */
const UI_BUGS = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B9'];
export const uiFlags = (): string[] => UI_BUGS.filter((b) => current.has(b)).map((b) => `k${b.slice(1)}`);
