#!/usr/bin/env node
/**
 * Key-guarded gateway for the vAI Search backend on the VPS.
 *
 *   Cloudflare Tunnel -> http://127.0.0.1:8081 (this gateway) -> http://127.0.0.1:8888 (SearXNG)
 *
 * The tunnel hostname is public, so SearXNG itself is never exposed: a request
 * is proxied only when it carries the shared key (`X-Vai-Key`) and targets one
 * of the allow-listed paths. Everything else gets a bare 403, with no hint of
 * what is behind it.
 *
 * The gateway also caps how many searches leave this machine per minute. The
 * upstream engines rate-limit by IP, and this IP is shared with everything
 * else hosted here, so a burst from the public site must not get it banned.
 * Runs with the system Node.js and no dependencies.
 */
import http from 'node:http';
import { pipeline, Readable } from 'node:stream';
import { createHash, timingSafeEqual } from 'node:crypto';

const KEY = process.env.SEARXNG_KEY ?? '';
const PORT = Number(process.env.GATEWAY_PORT ?? 8081);
const UPSTREAM_HOST = process.env.SEARXNG_HOST ?? '127.0.0.1';
const UPSTREAM_PORT = Number(process.env.SEARXNG_PORT ?? 8888);
/** Searches allowed through per minute, across all callers. */
const MAX_PER_MINUTE = Number(process.env.GATEWAY_MAX_PER_MINUTE ?? 150);
/** Simultaneous proxied requests; further ones get 503 instead of piling up. */
const MAX_IN_FLIGHT = Number(process.env.GATEWAY_MAX_IN_FLIGHT ?? 48);
const ALLOWED_PATHS = new Set(['/search', '/autocompleter']);

/**
 * Pages this machine fetches on the Worker's behalf, for engines that turn
 * away Cloudflare's network but answer this address. The Worker names one of
 * these URLs and nothing else is ever requested, so this is a short list of
 * fixed hosts, not an open proxy.
 */
const RELAY = [{ host: 'search.yahoo.co.jp', path: '/search' }];
const RELAY_TIMEOUT_MS = 12_000;
const RELAY_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const LANGUAGE_HEADER = /^[a-zA-Z0-9,;=\-. ]{1,120}$/;

if (KEY.length < 16) {
  console.error('SEARXNG_KEY must be set (at least 16 characters)');
  process.exit(1);
}

const digest = (text) => createHash('sha256').update(text, 'utf8').digest();

/** Constant-time comparison of SHA-256 digests, so neither timing nor length leaks. */
function authorized(req) {
  const header = req.headers['x-vai-key'];
  const given = Array.isArray(header) ? header[0] : header;
  if (typeof given !== 'string' || given.length === 0 || given.length > 512) return false;
  try {
    return timingSafeEqual(digest(given), digest(KEY));
  } catch {
    return false;
  }
}

/** Fixed-window counter of searches in the current minute. */
let windowStarted = Date.now();
let searches = 0;
function withinBudget() {
  const now = Date.now();
  if (now - windowStarted >= 60_000) {
    windowStarted = now;
    searches = 0;
  }
  if (searches >= MAX_PER_MINUTE) return false;
  searches += 1;
  return true;
}

let inFlight = 0;

/** The one URL in `raw` this gateway may fetch, or null. */
function relayTarget(raw) {
  if (typeof raw !== 'string' || raw.length > 2000) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const rule = RELAY.find((entry) => entry.host === url.hostname);
  return rule && url.pathname === rule.path ? url : null;
}

/** Fetches an allow-listed page and returns its body; upstream cookies and headers stay here. */
async function relay(url, req, res) {
  const language = req.headers['accept-language'];
  const headers = {
    'user-agent': RELAY_UA,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    ...(typeof language === 'string' && LANGUAGE_HEADER.test(language) ? { 'accept-language': language } : {}),
  };
  inFlight += 1;
  try {
    const upstream = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(RELAY_TIMEOUT_MS) });
    res.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') ?? 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    });
    if (upstream.body) {
      // The promise form of pipeline does not take a server response as its
      // destination, so the callback form is wrapped by hand.
      await new Promise((resolve, reject) => {
        pipeline(Readable.fromWeb(upstream.body), res, (error) => (error ? reject(error) : resolve()));
      });
    } else res.end();
  } catch {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad Gateway');
  } finally {
    inFlight -= 1;
  }
}

const server = http.createServer((req, res) => {
  const path = (req.url ?? '').split('?')[0];
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, POST' });
    res.end('Method Not Allowed');
    return;
  }
  if (!authorized(req) || !(ALLOWED_PATHS.has(path) || path === '/relay')) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  if ((path === '/search' || path === '/relay') && !withinBudget()) {
    res.writeHead(429, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '30' });
    res.end('Too Many Requests');
    return;
  }
  if (inFlight >= MAX_IN_FLIGHT) {
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '2' });
    res.end('Busy');
    return;
  }

  if (path === '/relay') {
    const target = relayTarget(new URL(req.url ?? '/', 'http://gateway').searchParams.get('url'));
    if (!target) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    relay(target, req, res);
    return;
  }

  inFlight += 1;
  const headers = { ...req.headers, host: `${UPSTREAM_HOST}:${UPSTREAM_PORT}` };
  // The key must not travel further than this process.
  delete headers['x-vai-key'];
  delete headers['connection'];

  let upstream;
  try {
    upstream = http.request(
      { host: UPSTREAM_HOST, port: UPSTREAM_PORT, method: req.method, path: req.url, headers },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
  } catch {
    inFlight -= 1;
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  upstream.setTimeout(20_000, () => upstream.destroy(new Error('upstream timeout')));
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad Gateway');
  });
  upstream.on('close', () => {
    inFlight -= 1;
  });
  req.pipe(upstream);
});

server.headersTimeout = 20_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 120_000;
// Loopback only: cloudflared is the only client that can reach this port.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`vAI Search gateway on 127.0.0.1:${PORT} -> ${UPSTREAM_HOST}:${UPSTREAM_PORT}, ${MAX_PER_MINUTE} searches/min`);
});
