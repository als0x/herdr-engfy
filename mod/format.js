// Display strings. Pure.

const LABELS = {
  review_requested: "Review requested",
  build_failed: "Pipeline failed",
  approval_required: "Approval needed",
  mentioned: "Mentioned you",
  directly_addressed: "Mentioned you",
  assigned: "Assigned to you",
  unmergeable: "Merge conflict",
  review_submitted: "Review submitted",
  dm: "Direct message",
  group: "Group",
  base: "Lark Base",
  approval: "Approval",
};

export function kindLabel(kind) {
  if (LABELS[kind]) return LABELS[kind];
  const spaced = String(kind).replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Compact age: "now", "5m", "3h", "2d". */
export function ago(time, now) {
  const s = Math.max(0, Math.floor((now - time) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return Math.floor(s / 60) + "m";
  if (s < 86400) return Math.floor(s / 3600) + "h";
  return Math.floor(s / 86400) + "d";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Local time for a preview header: "16 Dec 10:17". */
export function clock(time) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The person at the front of a Lark DM or group title ("Rina: deploy jam 3"), or null. */
export function splitWho(item) {
  if (item.source !== "lark" || (item.kind !== "dm" && item.kind !== "group")) return null;
  const m = /^(.{1,60}?): ([\s\S]*)$/.exec(String(item.title ?? ""));
  return m ? { who: m[1], text: m[2] } : null;
}

/** The author at the end of a GitLab meta line ("services/ui-distribution · sari"), or null. */
export function splitAuthor(item) {
  if (item.source !== "gitlab") return null;
  const meta = String(item.meta ?? "");
  const at = meta.lastIndexOf(" · ");
  return at > 0 ? { where: meta.slice(0, at), author: meta.slice(at + 3) } : null;
}
