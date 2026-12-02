// @vitest-environment node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  analyticsTags,
  archiveUrl,
  fetchDemo,
  injectAnalytics,
  readPin,
  verifyChecksum,
} from '../../scripts/demo/fetch.mjs';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('readPin', () => {
  test('accepts a release tag and a checksum', () => {
    const pin = { version: 'v1.2.3', sha256: 'a'.repeat(64) };
    expect(readPin(JSON.stringify(pin))).toEqual(pin);
  });

  test.each([
    [{ version: '1.2.3', sha256: 'a'.repeat(64) }, '"version" must be a release tag'],
    [{ version: 'v1.2.3/../x', sha256: 'a'.repeat(64) }, '"version" must be a release tag'],
    [{ version: 'v1.2.3', sha256: 'A'.repeat(64) }, '"sha256" must be 64 lowercase hex'],
    [{ version: 'v1.2.3' }, '"sha256" must be 64 lowercase hex'],
  ])('rejects %j', (pin, message) => {
    expect(() => readPin(JSON.stringify(pin))).toThrow(message);
  });
});

test('archiveUrl points at the release asset', () => {
  expect(archiveUrl('v1.2.3')).toBe(
    'https://github.com/kapantzak/job-applications-tracker/releases/download/v1.2.3/jobtrack-demo-v1.2.3.tar.gz',
  );
});

test('verifyChecksum rejects other bytes', () => {
  const bytes = Buffer.from('demo');
  expect(() => verifyChecksum(bytes, sha(bytes))).not.toThrow();
  expect(() => verifyChecksum(Buffer.from('other'), sha(bytes))).toThrow('Demo archive checksum mismatch');
});

describe('analyticsTags', () => {
  test('uses the default script without a Vercel config', () => {
    expect(analyticsTags(undefined)).toContain('<script defer src="/_vercel/insights/script.js"></script>');
  });

  test('uses the paths Vercel gives the build', () => {
    const config = JSON.stringify({
      analytics: { scriptSrc: 'abc123/script.js', viewEndpoint: 'abc123/view', eventEndpoint: 'abc123/event' },
    });
    expect(analyticsTags(config)).toContain(
      '<script defer src="/abc123/script.js" data-view-endpoint="/abc123/view" data-event-endpoint="/abc123/event"></script>',
    );
  });

  test('uses the base path when Vercel gives only that', () => {
    expect(analyticsTags(undefined, '/_custom')).toContain(
      '<script defer src="/_custom/insights/script.js" data-endpoint="/_custom/insights"></script>',
    );
  });

  test('escapes attribute values', () => {
    expect(analyticsTags(JSON.stringify({ analytics: { scriptSrc: '/a"<x' } }))).toContain('src="/a&quot;&lt;x"');
  });
});

test('injectAnalytics adds the tags to the head', () => {
  expect(injectAnalytics('<html><head><title>x</title></head></html>', '<script></script>')).toBe(
    '<html><head><title>x</title>  <script></script>\n  </head></html>',
  );
  expect(() => injectAnalytics('<html></html>', '')).toThrow('no </head>');
});

describe('fetchDemo', () => {
  let root: string;
  let archive: Buffer;
  const log = () => {};

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'demo-fetch-'));
    const src = join(root, 'src-demo');
    mkdirSync(join(src, 'assets'), { recursive: true });
    writeFileSync(join(src, 'index.html'), '<html><head><title>Demo</title></head><body></body></html>');
    writeFileSync(join(src, 'assets', 'app.js'), 'console.log(1)');
    execFileSync('tar', ['-czf', join(root, 'demo.tar.gz'), '-C', src, '.']);
    archive = readFileSync(join(root, 'demo.tar.gz'));
    mkdirSync(join(root, 'public'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  const pin = (sha256: string) => writeFileSync(join(root, 'demo.json'), JSON.stringify({ version: 'v1.2.3', sha256 }));

  test('downloads the pinned archive, unpacks it and adds analytics', async () => {
    pin(sha(archive));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array(archive)));
    await fetchDemo({ root, env: {}, log });
    expect(fetchSpy).toHaveBeenCalledWith(archiveUrl('v1.2.3'), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(readFileSync(join(root, 'public', 'demo', 'assets', 'app.js'), 'utf8')).toBe('console.log(1)');
    expect(readFileSync(join(root, 'public', 'demo', 'index.html'), 'utf8')).toContain('/_vercel/insights/script.js');
    expect(existsSync(join(root, 'public', '.demo-staging'))).toBe(false);
  });

  test('skips the download when the pinned demo is already there', async () => {
    pin(sha(archive));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array(archive)));
    await fetchDemo({ root, env: {}, log });
    await fetchDemo({ root, env: {}, log });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('fails on a checksum mismatch and keeps the demo it had', async () => {
    pin(sha(archive));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array(archive)));
    await fetchDemo({ root, env: {}, log });
    pin('0'.repeat(64));
    await expect(fetchDemo({ root, env: {}, log })).rejects.toThrow('checksum mismatch');
    expect(existsSync(join(root, 'public', 'demo', 'index.html'))).toBe(true);
  });

  test('fails when the release has no demo archive', async () => {
    pin(sha(archive));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('Not Found', { status: 404 }));
    await expect(fetchDemo({ root, env: {}, log })).rejects.toThrow('answered 404');
    expect(existsSync(join(root, 'public', 'demo'))).toBe(false);
  });

  test('rejects an archive with a link', async () => {
    const src = join(root, 'linked');
    mkdirSync(src);
    writeFileSync(join(src, 'index.html'), '<html><head></head></html>');
    symlinkSync('/etc/hosts', join(src, 'hosts'));
    execFileSync('tar', ['-czf', join(root, 'linked.tar.gz'), '-C', src, '.']);
    await expect(fetchDemo({ root, env: { DEMO_ARCHIVE: join(root, 'linked.tar.gz') }, log })).rejects.toThrow(
      'Demo archive contains a link: hosts',
    );
    expect(existsSync(join(root, 'public', 'demo'))).toBe(false);
  });

  test('uses DEMO_ARCHIVE without demo.json or a download', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await fetchDemo({ root, env: { DEMO_ARCHIVE: join(root, 'demo.tar.gz') }, log });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(existsSync(join(root, 'public', 'demo', 'index.html'))).toBe(true);
  });
});
