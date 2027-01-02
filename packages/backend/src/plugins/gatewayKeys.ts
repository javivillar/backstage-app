/**
 * The public key that the Keycloak of each programme signs with (design of phase 3, option A): a machine client of the
 * gateway is checked with it. Only public keys are read, and the address is made here, never taken from who asks.
 */
import { createPublicKey } from 'crypto';

export type RealmKey = { issuer: string; key?: string; why?: 'unreachable' | 'invalid' };
export type KeyReader = (zone: string, programme: string, domain: string) => Promise<RealmKey>;

const REALM = 'RefresquitoTime';
const KEPT_MS = 60_000;
const WAIT_MS = 5_000;
const MAX = 64 * 1024;
const MIN_BITS = 2048;

/** The body as text, or undefined when it is longer than MAX: what answers may not be a Keycloak. */
async function short(res: Response): Promise<string | undefined> {
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let r = await reader?.read(); r && !r.done; r = await reader?.read()) {
    size += r.value.length;
    if (size > MAX) {
      await reader?.cancel();
      return undefined;
    }
    chunks.push(r.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The key of a realm (base64 of its DER) as PEM; undefined when it is not an RSA key of MIN_BITS or more. */
function pemOf(text: string | undefined): string | undefined {
  try {
    const der = JSON.parse(text ?? '').public_key;
    if (typeof der !== 'string') return undefined;
    const key = createPublicKey({ key: Buffer.from(der, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < MIN_BITS) return undefined;
    return key.export({ type: 'spki', format: 'pem' }).toString();
  } catch {
    return undefined;
  }
}

export function keyReader(fetch: typeof globalThis.fetch = globalThis.fetch): KeyReader {
  const kept = new Map<string, { at: number; answer: Promise<RealmKey> }>();
  const ask = async (issuer: string): Promise<RealmKey> => {
    let text: string | undefined;
    try {
      const res = await fetch(issuer, { redirect: 'error', signal: AbortSignal.timeout(WAIT_MS) });
      if (!res.ok) return { issuer, why: 'unreachable' };
      text = await short(res);
    } catch {
      return { issuer, why: 'unreachable' };
    }
    const key = pemOf(text);
    return key ? { issuer, key } : { issuer, why: 'invalid' };
  };
  return (zone, programme, domain) => {
    const issuer = `https://iam.${zone}.${programme}.${domain}/realms/${REALM}`;
    const hit = kept.get(issuer);
    if (hit && Date.now() - hit.at < KEPT_MS) return hit.answer;
    const answer = ask(issuer);
    kept.set(issuer, { at: Date.now(), answer });
    return answer;
  };
}
