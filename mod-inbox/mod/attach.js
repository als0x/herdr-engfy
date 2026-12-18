// Files attached to a reply. Pure: what kind a file is, which paths are acceptable, the list of attachments.
// lark-cli takes a local file only as a path relative to its working directory (absolute paths and ".." are refused),
// so an attachment keeps the folder to run in and the bare file name.

export const MAX_ATTACHMENTS = 5;

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|heic)$/i;

/** "image" for the picture types Lark takes as images, else "file". */
export const attachKind = (name) => (IMAGE.test(String(name)) ? "image" : "file");

/** @returns {{path: string, dir: string, name: string, kind: "image"|"file"} | null} null for a path that cannot be sent */
export function makeAttachment(path) {
  const p = String(path ?? "");
  if (!p.startsWith("/") || /[\u0000-\u001f]/.test(p) || p.split("/").includes("..")) return null;
  const cut = p.lastIndexOf("/");
  const name = p.slice(cut + 1);
  if (!name) return null;
  return { path: p, dir: cut === 0 ? "/" : p.slice(0, cut), name, kind: attachKind(name) };
}

/** Adds `paths` to the attachments: the same file once, at most MAX_ATTACHMENTS. `skipped` are the paths not added. */
export function addAttachments(list, paths) {
  const next = [...list], skipped = [];
  for (const path of paths) {
    const att = makeAttachment(path);
    if (!att || (next.length >= MAX_ATTACHMENTS && !next.some((a) => a.path === att.path))) { skipped.push(path); continue; }
    if (!next.some((a) => a.path === att.path)) next.push(att);
  }
  return { list: next, skipped };
}

/** The file dialog's output, one path per line. */
export const parsePicked = (out) => String(out ?? "").split("\n").map((s) => s.trim()).filter(Boolean);

/** What my own line shows for a message with attachments: the text, then one line per file. */
export const withAttachments = (text, attachments) =>
  [text, ...attachments.map((a) => "📎 " + a.name)].filter((s) => s !== "").join("\n");
