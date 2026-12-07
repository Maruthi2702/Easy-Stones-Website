import { afterEach, describe, expect, it } from 'vitest';
import { ALL_AREAS, connectionsPerInstance, mongoWanted, postgresOnlyProblems } from './boot.ts';

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

describe('MongoDB on a Lambda', () => {
  it('is connected only when a URI is given', () => {
    expect(mongoWanted({})).toBe(false);
    expect(mongoWanted({ MONGO_URI: '' })).toBe(false);
    expect(mongoWanted({ MONGO_URI: '  ' })).toBe(false);
    expect(mongoWanted({ MONGO_URI: 'off' })).toBe(false);
    expect(mongoWanted({ MONGO_URI: 'OFF' })).toBe(false);
    expect(mongoWanted({ MONGO_URI: 'mongodb://localhost:27017/x' })).toBe(true);
  });
});

describe('a Postgres-only function', () => {
  it('needs DATABASE_URL and every area on Postgres', () => {
    for (const a of ALL_AREAS) delete process.env[`DB_${a.toUpperCase()}`];
    delete process.env.DB_INVENTORY;
    delete process.env.DATABASE_URL;
    const problems = postgresOnlyProblems();
    expect(problems[0]).toMatch(/DATABASE_URL/);
    expect(problems[1]).toMatch(/customers/);
    expect(problems[1]).toMatch(/permits/);
  });
  it('is fine once the url is there and every switch says postgres', () => {
    process.env.DATABASE_URL = 'postgres://app_iam@host:5432/app?auth=iam';
    for (const a of ALL_AREAS) process.env[`DB_${a.toUpperCase()}`] = 'postgres';
    expect(postgresOnlyProblems()).toEqual([]);
  });
  it('names only the areas still on Mongo', () => {
    process.env.DATABASE_URL = 'postgres://x';
    for (const a of ALL_AREAS) process.env[`DB_${a.toUpperCase()}`] = 'postgres';
    process.env.DB_HOLDS = 'mongo';
    expect(postgresOnlyProblems()).toEqual(['these areas are not on Postgres (DB_<AREA>=postgres): holds']);
  });
});

describe('connections per instance', () => {
  it('is three on Lambda (a transaction plus what runs inside it) and ten elsewhere, unless told', () => {
    expect(connectionsPerInstance({ RUNTIME: 'lambda' })).toBe(3);
    expect(connectionsPerInstance({})).toBe(10);
    expect(connectionsPerInstance({ RUNTIME: 'lambda', DB_POOL_MAX: '3' })).toBe(3);
    expect(connectionsPerInstance({ RUNTIME: 'lambda', DB_POOL_MAX: '0' })).toBe(3);
    expect(connectionsPerInstance({ RUNTIME: 'lambda', DB_POOL_MAX: '999' })).toBe(3);
    expect(connectionsPerInstance({ DB_POOL_MAX: 'x' })).toBe(10);
  });
});
