/** Every place that names the version has to name the same one. */

import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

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
