// Single-poller lock kept in shared state: only one copy of the mod polls and notifies.

/**
 * @param {{owner: string, at: number} | null | undefined} lock
 * @returns {{acquired: boolean, lock: {owner: string, at: number}}}
 */
export function tryAcquire(lock, owner, now, ttlMs) {
  const valid = lock && typeof lock.owner === "string" && typeof lock.at === "number";
  if (!valid || lock.owner === owner || now - lock.at > ttlMs) {
    return { acquired: true, lock: { owner, at: now } };
  }
  return { acquired: false, lock };
}
