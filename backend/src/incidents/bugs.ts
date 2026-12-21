/** Injected bugs for the blind test run (docs/bugs.md). Default: none. The e2e harness never reads this. */
const active = () => new Set((process.env.BUGS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
export const bug = (id: string): boolean => active().has(id);
export const activeBugs = (): string[] => [...active()];
