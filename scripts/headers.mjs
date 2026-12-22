#!/usr/bin/env node
/**
 * Writes public/_headers: the headers Cloudflare attaches to the app's static
 * files, chief of them the Content-Security-Policy.
 *
 *   node scripts/headers.mjs
 *
 * The policy allows exactly one inline script: the line in index.html that
 * applies the remembered theme before the first paint. It is allowed by its
 * hash, computed here from index.html itself, so the two cannot drift apart.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = new URL("../index.html", import.meta.url);
const TARGET = new URL("../public/_headers", import.meta.url);

const html = readFileSync(SOURCE, "utf8");
const inline = /<script>([\s\S]*?)<\/script>/.exec(html);
if (!inline) throw new Error("index.html has no inline script; remove the hash from this script");
const hash = createHash("sha256").update(inline[1]).digest("base64");

const policy = [
	"default-src 'self'",
	`script-src 'self' 'sha256-${hash}' https://challenges.cloudflare.com`,
	"style-src 'self'",
	// Result pictures and icons come from their own sites; icons as data URLs.
	// blob: is for the local custom backdrop, which never leaves the device.
	"img-src 'self' data: blob: https:",
	"media-src 'self' blob:",
	"connect-src 'self'",
	"frame-src https://challenges.cloudflare.com",
	"font-src 'self'",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
].join("; ");

const headers = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: ${policy}

/
  Cache-Control: no-cache

/index.html
  Cache-Control: no-cache

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/bg-*
  Cache-Control: public, max-age=604800, stale-while-revalidate=86400
`;

mkdirSync(dirname(fileURLToPath(TARGET)), { recursive: true });
writeFileSync(TARGET, headers);
console.log(`wrote ${fileURLToPath(TARGET)} (inline script ${hash.slice(0, 12)}…)`);
