// The Services Focus list under the GitLab tab: which services to show and what to put in the dropdown. Pure.
export const FOCUS_ALL = "all";
const MAX_ROWS = 200; // what "All" shows

/** The dropdown's entries: the last part of a project path, or the whole path when two services end the same way. */
export function serviceLabels(paths) {
  const last = (p) => p.slice(p.lastIndexOf("/") + 1);
  return paths.map((path) => ({ path, label: paths.filter((q) => last(q) === last(path)).length > 1 ? path : last(path) }));
}

/**
 * The rows to draw. `data` maps a path to {state: "loading"|"ok"|"error", mrs?, error?}; `selected` is FOCUS_ALL or a path.
 * @returns {{rows: any[], loading: boolean, errors: {path: string, error: string}[]}}
 */
export function pickRows(data, selected) {
  const wanted = selected === FOCUS_ALL ? Object.keys(data) : [selected];
  const rows = [];
  const errors = [];
  let loading = wanted.length === 0 || wanted.some((p) => !data[p]);
  for (const p of wanted) {
    const d = data[p];
    if (!d) continue;
    if (d.state === "loading") loading = true;
    else if (d.state === "error") errors.push({ path: p, error: String(d.error ?? "") });
    else rows.push(...(d.mrs ?? []));
  }
  rows.sort((a, b) => b.time - a.time);
  return { rows: rows.slice(0, MAX_ROWS), loading, errors };
}

// The divider between the GitLab list and Services Focus: the lower half's share of the column, kept in px between these.
export const MIN_TOP = 200;
export const MIN_BOTTOM = 120;

/** The lower half's height in px, or null while the column's size is not known yet. */
export function splitHeight(frac, colH) {
  if (!(colH > 0)) return null;
  if (colH < MIN_TOP + MIN_BOTTOM) return Math.round(colH / 2);
  return Math.min(colH - MIN_TOP, Math.max(MIN_BOTTOM, Math.round(frac * colH)));
}

/** The share after the divider was dragged `dy` px down from where it was (up is negative: the lower half grows). */
export function fracFromDrag(startFrac, dy, colH) {
  if (!(colH > 0)) return startFrac;
  const bottom = Math.min(colH - MIN_TOP, Math.max(MIN_BOTTOM, startFrac * colH - dy));
  return bottom / colH;
}

/** A remembered share, or one half when it is missing or unreasonable. */
export const cleanFrac = (v) => (typeof v === "number" && v >= 0.1 && v <= 0.9 ? v : 0.5);

/** Which tabs show the Services Focus list: All and GitLab, not Lark (nothing of it is Lark) and not Needs me. */
export const focusVisible = (filter) => filter === "all" || filter === "gitlab";
