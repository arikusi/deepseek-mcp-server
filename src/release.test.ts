/** Things that have to change together and are easy to forget. */

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const text = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const read = (path: string) => JSON.parse(text(path));

it('has one version number', () => {
  const { version } = read('package.json');
  const lock = read('package-lock.json');
  const registry = read('server.json');
  const worker = read('worker/package.json');
  const workerLock = read('worker/package-lock.json');
  expect({
    lock: [lock.version, lock.packages[''].version],
    registry: [registry.version, ...registry.packages.map((p: any) => p.version)],
    worker: [worker.version, workerLock.version, workerLock.packages[''].version],
  }).toEqual({
    lock: [version, version],
    registry: registry.packages.map(() => version).concat(version),
    worker: [version, version, version],
  });
});

it('keeps the registry description within the 100 characters allowed', () => {
  expect(read('server.json').description.length).toBeLessThanOrEqual(100);
});

it('documents every setting wherever settings are listed', () => {
  const settings = new Set(
    [...text('src/config.ts').matchAll(/(?:env\w*\('|process\.env\.)([A-Z_]+)/g)].map((m) => m[1])
  );
  expect(settings.size).toBeGreaterThan(20);
  for (const path of ['README.md', 'llms-full.txt', '.env.example']) {
    const documented = text(path);
    expect([...settings].filter((name) => !documented.includes(name)), path).toEqual([]);
  }
});

it('has a changelog entry with a compare link for this version', () => {
  const { version } = read('package.json');
  const changelog = text('CHANGELOG.md');
  expect(changelog).toContain(`## [${version}] - `);
  expect(changelog).toContain(`\n[${version}]: https://`);
});
