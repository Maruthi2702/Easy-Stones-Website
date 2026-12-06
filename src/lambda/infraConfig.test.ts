import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODULES, MODULE_NAMES } from './modules.ts';
import { JOB_SPECS } from '../jobs/registry.ts';
import { renderInfraConfig } from '../../scripts/lambda-infra-config.ts';

const text = renderInfraConfig();

describe('the config written for the infra repo', () => {
  it('names every function and every path once', () => {
    for (const name of MODULE_NAMES) expect(text).toContain(`- name: ${name}\n`);
    for (const name of MODULE_NAMES) for (const p of MODULES[name].prefixes) expect(text.split(`        - ${p}\n`).length - 1, p).toBe(1);
  });
  it('schedules every job that has a clock, and none that does not', () => {
    for (const [job, spec] of Object.entries(JOB_SPECS)) {
      expect(text.includes(`- name: ${job}\n`), job).toBe(spec.schedule !== null);
    }
  });
  it('keeps the schedules paused and one function as the catch-all', () => {
    expect(text).toContain('schedulesEnabled: false');
    expect(text.match(/catchAll: true/g)).toHaveLength(1);
  });
  it('matches the infra repo\'s copy when LAMBDA_INFRA_DIR points at it', () => {
    const dir = process.env.LAMBDA_INFRA_DIR;
    if (!dir) return;
    expect(fs.readFileSync(path.join(dir, 'config', 'lambda-app.yaml'), 'utf8')).toBe(text);
  });
});
