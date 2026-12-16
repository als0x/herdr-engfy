// Messages I have sent from the popup, shown the moment Enter is pressed and settled when Lark answers. Pure.

/** My message while it is on its way: shown at once, marked `sending`. */
export const pendingLine = (n, text, now = Date.now()) => ({ id: "pending-" + n, who: "Kamu", own: true, text, time: now, sending: true });

/**
 * Lark answered: swap the pending line for the confirmed one in place, or, when there is none (a record comment
 * returns no message), keep the line and only clear its sending mark.
 */
export function settle(lines, pendingId, line) {
  return lines.map((l) => {
    if (l.id !== pendingId) return l;
    if (line) return line;
    const { sending: _sending, ...rest } = l;
    return rest;
  });
}

/** Sending failed: take the message back out. */
export const drop = (lines, id) => lines.filter((l) => l.id !== id);
