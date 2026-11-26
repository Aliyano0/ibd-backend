import { hashIp } from "@utils/internal-signing.js";

/**
 * What to write in a log line for a client address. With `IP_HASH_SECRET` set, a keyed hash (the same visitor still
 * correlates, the address itself is never stored). Without it, the address unchanged, as before spec 051.
 * Never use this for an address that has to be passed on as-is.
 */
export function ipForLog(ip: string | undefined): string | undefined {
  const secret = process.env.IP_HASH_SECRET?.trim();
  return ip && secret ? `iphash:${hashIp(ip, secret)}` : ip;
}
