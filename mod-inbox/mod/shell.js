// Run a program through the user's login shell.
//
// herdr-app started from the Dock or Finder does not inherit the shell environment, so `glab` (token in an
// env var) and `lark-cli` (installed under nvm) are not found or not authenticated when exec()'d directly.
// A login + interactive shell sets that environment up. Shell startup files may print to stdout, so the
// real output, stderr and exit code are carried between markers instead of being trusted as-is.

const RESULT = /\n__INBOX_BEGIN__\n([\s\S]*)\n__INBOX_ERR__\n([\s\S]*)\n__INBOX_END__(\d+)\n/;

/** POSIX single-quote: safe for any argument. */
export const quote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

/**
 * @param {(cmd: string, args: string[], opts?: object) => Promise<{code: number, stdout: string, stderr: string}>} exec
 * @param {string} shell e.g. "/bin/zsh"
 * @param {string[]} flags e.g. ["-lic"]: login + interactive + run the next argument
 * @param {string} prelude text run before the command (tests use it to simulate startup noise)
 */
export function wrapExec(exec, shell, flags = ["-lic"], prelude = "") {
  return async (cmd, args = [], opts) => {
    const line = [cmd, ...args].map(quote).join(" ");
    const script =
      prelude +
      "printf '\\n__INBOX_BEGIN__\\n'; __e=$(mktemp); " + line + ' 2>"$__e"; __rc=$?; ' +
      "printf '\\n__INBOX_ERR__\\n'; cat \"$__e\"; rm -f \"$__e\"; printf '\\n__INBOX_END__%s\\n' \"$__rc\"";
    const r = await exec(shell, [...flags, script], opts);
    const m = RESULT.exec(r.stdout);
    return m ? { code: Number(m[3]), stdout: m[1], stderr: m[2] } : r;
  };
}

const PROBE = "command -v node; command -v lark-cli";
const ABSOLUTE = /^\/[^\n\0]+$/;

/**
 * Starting a login shell costs about a second on every call, and `lark-cli` is polled and read often. Find `node` and
 * `lark-cli` once through the shell, then run lark-cli as `node <lark-cli> ...` directly (it is a node script, and node
 * is only missing from the PATH of an app started from the Dock). Everything else, glab included, keeps using `slow`.
 * @param {(cmd: string, args: string[], opts?: object) => Promise<{code: number, stdout: string, stderr: string}>} slow
 * @param {(cmd: string, args: string[], opts?: object) => Promise<{code: number, stdout: string, stderr: string}>} exec
 */
export function withDirectLark(slow, exec) {
  let tools = null;
  let pending = null;
  const locate = () => (pending ??= slow("/bin/sh", ["-c", PROBE])
    .then((r) => {
      const [node, cli] = String(r.stdout).split("\n").map((s) => s.trim());
      tools = r.code === 0 && ABSOLUTE.test(node ?? "") && ABSOLUTE.test(cli ?? "") ? { node, cli } : null;
    })
    .catch(() => { tools = null; })
    .finally(() => { pending = null; }));
  return async (cmd, args = [], opts) => {
    if (cmd.startsWith("/")) return exec(cmd, args, opts); // an absolute path needs no shell to be found
    if (cmd !== "lark-cli") return slow(cmd, args, opts);
    if (!tools) await locate();
    if (!tools) return slow(cmd, args, opts);
    try {
      return await exec(tools.node, [tools.cli, ...args], opts);
    } catch (_) {
      tools = null; // node or lark-cli moved (an nvm switch): use the shell now and look again next time
      return slow(cmd, args, opts);
    }
  };
}
