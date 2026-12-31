/**
 * The search of the console over the alerts of the Wazuh of a zone: the _search of its indexer (OpenSearch) on
 * wazuh-alerts-*, and nothing else. Every page that shows what Wazuh saw uses this one (the SFTP mailboxes, the APISIX
 * gateways), and each one keeps its own query and says what the answer means.
 *
 *   const search = wazuhReader(config, 'nato', logger);   // undefined: that zone has no Wazuh configured ("not-configured")
 *   const { hits, aggregations } = await search({ size: 0, query: …, aggs: … });    // it throws a WazuhError: "unreachable"
 *
 * Config, one for each zone (the account only needs to read wazuh-alerts-*):
 *   console.wazuh.<zone>: { url: https://<indexer>:9200, user, password, ca }      ca: PEM; without it, the CAs of Node
 *
 * A search that fails is written in the log here, so a page can say "unreachable" and nothing else. An answer has 4 MB at most: ask
 * for few fields, because a client without an account can send very long names, and count in a search of its own, with size 0.
 *
 * An answer that is not whole (a shard that failed, a search that ran out of time) is refused: a figure counted on a part
 * of the alerts would be a wrong one. With no alert at all the answer is empty, also when Wazuh never heard of the machine:
 * who asks has to tell "nothing happened" from "nobody looked".
 */
import type { LoggerService } from '@backstage/backend-plugin-api';
import type { Config } from '@backstage/config';
import { request as httpsRequest } from 'node:https';

export type WazuhAnswer = {
  /** the _source of each alert, in the order of the query */
  hits: Array<Record<string, unknown>>;
  aggregations: Record<string, unknown>;
};
/** Why a search failed, without any credential and without anything of the answer. */
export class WazuhError extends Error {
  constructor(message: string, /** its answer did not fit: one with less in it may */ readonly tooLarge = false) {
    super(message);
  }
}
/** query: the body of a _search. It throws a WazuhError. */
export type WazuhSearch = (query: Record<string, unknown>) => Promise<WazuhAnswer>;

const PATH = '/wazuh-alerts-*/_search';
/** For all of it, from the connection to the last byte. */
const TIME_MS = 10_000;
const MAX_BYTES = 4 * 1024 * 1024;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (v: unknown, k: string): unknown => (isObject(v) && Object.prototype.hasOwnProperty.call(v, k) ? v[k] : undefined);
const textOf = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Where to ask, or what is wrong in the config. Never its values. */
function targetOf(url: string): URL | string {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return 'url is not an address';
  }
  if (target.protocol !== 'https:') return 'url must be https';
  if (target.username || target.password || target.search || target.hash) return 'url is only https://<host>:<port>';
  target.pathname = `${target.pathname.replace(/\/+$/, '')}${PATH}`;
  return target;
}

function answerOf(text: string): WazuhAnswer {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('its answer is not JSON');
  }
  const hits = own(own(raw, 'hits'), 'hits');
  if (!Array.isArray(hits)) throw new Error('its answer is not the one of a search');
  if (own(raw, 'timed_out') !== false || own(own(raw, '_shards'), 'failed') !== 0) throw new Error('its answer is not whole');
  const aggregations = own(raw, 'aggregations');
  return { hits: hits.map(h => own(h, '_source')).filter(isObject), aggregations: isObject(aggregations) ? aggregations : {} };
}

export function wazuhReader(config: Config, zone: string, logger: Pick<LoggerService, 'warn'>, request: typeof httpsRequest = httpsRequest): WazuhSearch | undefined {
  const mine = own(config.getOptional('console.wazuh'), zone);
  const [url, user, ca] = ['url', 'user', 'ca'].map(k => textOf(own(mine, k)));
  const password = own(mine, 'password');
  if (!url) return undefined;

  const ask = (target: URL, body: string) =>
    new Promise<string>((done, fail) => {
      const signal = AbortSignal.timeout(TIME_MS);
      // of an error only its code: its text may have what was sent or received
      const failed = (e: Error) => fail(new Error(signal.aborted ? `no answer in ${TIME_MS / 1000} seconds` : `no answer (${(e as NodeJS.ErrnoException).code ?? 'unknown error'})`));
      const req = request(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        auth: `${user}:${password}`,
        // said here, because NODE_TLS_REJECT_UNAUTHORIZED=0 would switch it off for the whole process
        rejectUnauthorized: true,
        ...(ca ? { ca } : {}),
        signal,
      }, res => {
        res.on('error', failed);
        res.on('aborted', () => failed(new Error()));
        // also a redirection: nothing is followed
        if (res.statusCode !== 200) {
          fail(new Error(`it answered ${res.statusCode}`));
          req.destroy();
          return;
        }
        const parts: Buffer[] = [];
        let size = 0;
        res.on('data', (part: Buffer) => {
          size += part.length;
          if (size > MAX_BYTES) {
            fail(new WazuhError(`its answer has more than ${MAX_BYTES / 2 ** 20} MB`, true));
            req.destroy();
          } else parts.push(part);
        });
        res.on('end', () => done(Buffer.concat(parts).toString('utf8')));
      });
      req.on('error', failed);
      req.end(body);
    });

  return async query => {
    try {
      const target = targetOf(url);
      if (typeof target === 'string') throw new Error(`console.wazuh.${zone}: ${target}`);
      if (!user || typeof password !== 'string' || !password) throw new Error(`console.wazuh.${zone}: user and password are needed`);
      return answerOf(await ask(target, JSON.stringify(query)));
    } catch (e) {
      const error = new WazuhError(`The Wazuh of ${zone}: ${(e as Error).message}`, e instanceof WazuhError && e.tooLarge);
      logger.warn(error.message);
      throw error;
    }
  };
}
