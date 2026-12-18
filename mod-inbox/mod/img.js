// Pictures from Lark chats, downloaded only when the user asks and removed when the popup closes.
// The folder is private (mode 700) and lives under the app folder, because the UI only draws files from there.

export const IMG_DIR = "inbox/img";

const MESSAGE = /^om_[A-Za-z0-9]+$/;
const KEY = /^img_[A-Za-z0-9_-]+$/;

/**
 * @param {(cmd: string, args: string[], opts?: {cwd?: string}) => Promise<{code: number, stdout: string, stderr: string}>} exec
 * @returns {Promise<{path: string} | {error: string}>} `path` is relative to the app folder, as image() wants it
 */
export async function downloadImage(exec, appHome, messageId, key) {
  if (!MESSAGE.test(String(messageId)) || !KEY.test(String(key))) return { error: "invalid picture reference" };
  const name = key + ".png";
  const dir = appHome + "/" + IMG_DIR;
  let r;
  try {
    // lark-cli writes --output relative to its working directory and only inside it, hence the cwd.
    const made = await exec("/bin/mkdir", ["-m", "700", "-p", "--", dir]);
    if (made.code !== 0) return { error: (made.stderr || "").trim() || "the picture folder could not be created" };
    r = await exec("lark-cli", ["im", "+messages-resources-download", "--message-id", messageId, "--file-key", key, "--type", "image", "--output", name, "--as", "user", "--format", "json"], { cwd: dir });
  } catch (e) {
    return { error: "lark-cli could not be run: " + (e?.message ?? e) };
  }
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch (_) {
    // reported below
  }
  if (json?.ok === false) return { error: String(json.error?.message ?? "download failed") };
  if (r.code !== 0) return { error: (r.stderr || "").trim() || "lark-cli exited with code " + r.code };
  if (!json?.data?.saved_path) return { error: "the download result could not be read" };
  const file = await fixExtension(exec, dir, name);
  return { path: IMG_DIR + "/" + file, ...(await pixelSize(exec, dir + "/" + file)) };
}

/** The picture's size in pixels, from macOS `sips`; nothing when it cannot be read (the popup then reserves a square). */
async function pixelSize(exec, file) {
  try {
    const r = await exec("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]);
    if (r.code !== 0) return {};
    const width = Number(/pixelWidth:\s*(\d+)/.exec(r.stdout)?.[1]);
    const height = Number(/pixelHeight:\s*(\d+)/.exec(r.stdout)?.[1]);
    return width > 0 && height > 0 ? { width, height } : {};
  } catch (_) {
    return {};
  }
}

/** The box a picture is shown in: scaled down to fit `max` x `max`, proportions kept, never enlarged. A square when the size is unknown. */
export function fitBox(width, height, max) {
  if (!(width > 0) || !(height > 0)) return { w: max, h: max };
  const k = Math.min(1, max / width, max / height);
  return { w: Math.max(1, Math.round(width * k)), h: Math.max(1, Math.round(height * k)) };
}

const EXT = { "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/** The picture is saved as .png whatever it is; rename it to what its content says, so the UI is not misled. */
async function fixExtension(exec, dir, name) {
  try {
    const mime = ((await exec("/usr/bin/file", ["--mime-type", "-b", dir + "/" + name])).stdout || "").trim();
    const ext = EXT[mime];
    if (!ext) return name;
    const renamed = name.replace(/\.png$/, "." + ext);
    const moved = await exec("/bin/mv", ["--", dir + "/" + name, dir + "/" + renamed]);
    return moved.code === 0 ? renamed : name;
  } catch (_) {
    return name;
  }
}

/** Delete every downloaded picture. Never throws: a missing folder or a file in use is fine. */
export async function sweepImages(fs, appHome) {
  const dir = appHome + "/" + IMG_DIR;
  let names = [];
  try {
    names = await fs.readdir(dir);
  } catch (_) {
    return;
  }
  for (const n of names) await fs.unlink(dir + "/" + n).catch(() => {});
}
