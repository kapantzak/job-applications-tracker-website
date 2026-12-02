// Puts the app's browse-only demo under public/demo/ before `astro build` and `astro dev`. The app's release
// workflow attaches the demo archive to each GitHub release; demo.json pins the version and the archive's
// SHA-256, and any mismatch fails the build. Set DEMO_ARCHIVE to a local .tar.gz to try an unreleased demo
// (no checksum check). `--optional` (used by `npm run dev`) only warns when the demo cannot be fetched.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = 'kapantzak/job-applications-tracker';
const VERSION = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const SHA256 = /^[0-9a-f]{64}$/;

export const archiveUrl = (version) =>
  `https://github.com/${REPO}/releases/download/${version}/jobtrack-demo-${version}.tar.gz`;

export function readPin(text) {
  const pin = JSON.parse(text);
  if (typeof pin?.version !== 'string' || !VERSION.test(pin.version)) {
    throw new Error(`demo.json: "version" must be a release tag such as v1.2.3, got ${JSON.stringify(pin?.version)}`);
  }
  if (typeof pin.sha256 !== 'string' || !SHA256.test(pin.sha256)) {
    throw new Error('demo.json: "sha256" must be 64 lowercase hex characters');
  }
  return { version: pin.version, sha256: pin.sha256 };
}

export function verifyChecksum(bytes, sha256) {
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== sha256) throw new Error(`Demo archive checksum mismatch: expected ${sha256}, got ${actual}`);
}

const attr = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const absolute = (url) => (/^(https?:\/\/|\/)/.test(url) ? url : `/${url}`);

// Vercel Web Analytics for a plain HTML page, with the paths Vercel gives the build in
// PUBLIC_VERCEL_OBSERVABILITY_CLIENT_CONFIG and PUBLIC_VERCEL_OBSERVABILITY_BASEPATH, picked the way
// @vercel/analytics (2.0.1, loadProps) picks them for the rest of the site.
export function analyticsTags(configString, basePath) {
  let config = {};
  try {
    config = JSON.parse(configString ?? '{}')?.analytics ?? {};
  } catch {
    // An unreadable config falls back to the base path or the default script path.
  }
  const base = typeof basePath === 'string' && basePath !== '' ? basePath : null;
  const src =
    typeof config.scriptSrc === 'string'
      ? absolute(config.scriptSrc)
      : base
        ? absolute(`${base}/insights/script.js`)
        : '/_vercel/insights/script.js';
  const data = [
    ['view-endpoint', config.viewEndpoint],
    ['event-endpoint', config.eventEndpoint],
    ['session-endpoint', config.sessionEndpoint],
    ['endpoint', typeof config.endpoint === 'string' ? config.endpoint : base ? `${base}/insights` : undefined],
  ]
    .filter(([, value]) => typeof value === 'string')
    .map(([name, value]) => ` data-${name}="${attr(absolute(value))}"`)
    .join('');
  return [
    '<script>window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };</script>',
    `<script defer src="${attr(src)}"${data}></script>`,
  ].join('\n    ');
}

export function injectAnalytics(html, tags) {
  if (!html.includes('</head>')) throw new Error('Demo index.html has no </head>');
  return html.replace('</head>', `  ${tags}\n  </head>`);
}

// Fails a stalled download instead of hanging the build.
const DOWNLOAD_TIMEOUT_MS = 120_000;

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Downloading ${url} answered ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// The demo is plain files; a link could make Astro copy something outside it into the site.
function assertNoLinks(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error(`Demo archive contains a link: ${name}`);
    if (stat.isDirectory()) assertNoLinks(path);
  }
}

export async function fetchDemo({ root, env = process.env, log = console.log }) {
  const publicDir = join(root, 'public');
  const target = join(publicDir, 'demo');
  const stampFile = join(target, '.pin');
  const local = env.DEMO_ARCHIVE ? resolve(env.DEMO_ARCHIVE) : null;

  let bytes;
  let stamp;
  if (local) {
    log(`DEMO_ARCHIVE is set: using ${local} without the pinned checksum`);
    bytes = readFileSync(local);
    stamp = `local ${createHash('sha256').update(bytes).digest('hex')}`;
  } else {
    const pin = readPin(readFileSync(join(root, 'demo.json'), 'utf8'));
    stamp = `${pin.version} ${pin.sha256}`;
    if (existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp) {
      log(`Demo ${pin.version} is already in public/demo/`);
      return;
    }
    const url = archiveUrl(pin.version);
    log(`Downloading ${url}`);
    bytes = await download(url);
    verifyChecksum(bytes, pin.sha256);
  }

  // Unpacked next to the target and swapped in at the end, so a failure never leaves half a demo.
  const staging = join(publicDir, '.demo-staging');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const archive = join(staging, 'demo.tar.gz');
    writeFileSync(archive, bytes);
    const unpacked = join(staging, 'demo');
    mkdirSync(unpacked);
    execFileSync('tar', ['-xzf', archive, '-C', unpacked, '--no-same-owner']);
    assertNoLinks(unpacked);
    const index = join(unpacked, 'index.html');
    if (!existsSync(index)) throw new Error('Demo archive has no index.html');
    writeFileSync(index, injectAnalytics(readFileSync(index, 'utf8'), analyticsTags(env.PUBLIC_VERCEL_OBSERVABILITY_CLIENT_CONFIG, env.PUBLIC_VERCEL_OBSERVABILITY_BASEPATH)));
    writeFileSync(join(unpacked, '.pin'), stamp);
    rmSync(target, { recursive: true, force: true });
    renameSync(unpacked, target);
    log('Demo written to public/demo/');
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const optional = process.argv.includes('--optional');
  try {
    await fetchDemo({ root: fileURLToPath(new URL('../..', import.meta.url)) });
  } catch (err) {
    if (!optional) throw err;
    console.warn(`Warning: the demo was not updated (${err instanceof Error ? err.message : err}); /demo/ may be missing or old.`);
  }
}
