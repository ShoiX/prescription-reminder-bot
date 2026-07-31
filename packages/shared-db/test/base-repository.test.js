import { describe, expect, it, vi } from 'vitest';
import { createBaseRepository } from '../src/base-repository.js';

const fakePool = (rows = []) => ({ query: vi.fn().mockResolvedValue({ rows, rowCount: rows.length }) });

describe('createBaseRepository', () => {
  it('rejects a table name that is not a plain identifier', () => {
    expect(() => createBaseRepository({ pool: fakePool(), table: 'users; DROP TABLE users' })).toThrow(
      /unsafe SQL identifier/,
    );
  });

  it('exposes no unscoped findById', () => {
    const repo = createBaseRepository({ pool: fakePool(), table: 'prescriptions' });
    expect(repo.findById).toBeUndefined();
  });
});

describe('findByIdForUser', () => {
  it('always scopes the read by user_id', async () => {
    const pool = fakePool([{ id: '1' }]);
    const repo = createBaseRepository({ pool, table: 'prescriptions' });

    await repo.findByIdForUser({ id: '1', userId: '45' });

    const [text, params] = pool.query.mock.calls[0];
    expect(text).toContain('AND user_id = $2');
    expect(params).toEqual(['1', '45']);
  });

  it('returns null when the row is not this user’s', async () => {
    const repo = createBaseRepository({ pool: fakePool([]), table: 'prescriptions' });
    expect(await repo.findByIdForUser({ id: '1', userId: '999' })).toBeNull();
  });

  it('rejects an unsafe column name in the select list', async () => {
    const repo = createBaseRepository({ pool: fakePool(), table: 'prescriptions' });
    await expect(
      repo.findByIdForUser({ id: '1', userId: '45', columns: ['id', 'x; DROP TABLE users'] }),
    ).rejects.toThrow(/unsafe SQL identifier/);
  });
});

describe('conditionalUpdate', () => {
  it('binds every value as a parameter and interpolates only column names', async () => {
    const pool = fakePool([{ id: '1', status: 'ocr_requested' }]);
    const repo = createBaseRepository({ pool, table: 'prescriptions' });

    await repo.conditionalUpdate({
      id: '1',
      set: { status: 'ocr_requested' },
      where: { status: 'uploaded' },
    });

    const [text, params] = pool.query.mock.calls[0];
    expect(text).toBe(
      'UPDATE prescriptions SET status = $1 WHERE id = $2 AND status = $3 RETURNING *',
    );
    expect(params).toEqual(['ocr_requested', '1', 'uploaded']);
  });

  it('returns null when the row is already in a different state', async () => {
    const repo = createBaseRepository({ pool: fakePool([]), table: 'prescriptions' });

    const claimed = await repo.conditionalUpdate({
      id: '1',
      set: { status: 'sig_requested' },
      where: { status: 'ocr_requested' },
    });

    expect(claimed).toBeNull();
  });

  it('adds the user scope when a userId is given', async () => {
    const pool = fakePool([{ id: '1' }]);
    const repo = createBaseRepository({ pool, table: 'prescriptions' });

    await repo.conditionalUpdate({
      id: '1',
      userId: '45',
      set: { status: 'confirmed' },
      where: { status: 'awaiting_confirmation' },
    });

    const [text, params] = pool.query.mock.calls[0];
    expect(text).toContain('WHERE id = $2 AND user_id = $3 AND status = $4');
    expect(params).toEqual(['confirmed', '1', '45', 'awaiting_confirmation']);
  });

  it('omits the user scope when no userId is given, for pipeline-owned transitions', async () => {
    const pool = fakePool([{ id: '1' }]);
    const repo = createBaseRepository({ pool, table: 'prescriptions' });

    await repo.conditionalUpdate({ id: '1', set: { status: 'parsed' } });

    expect(pool.query.mock.calls[0][0]).not.toContain('user_id');
  });

  it('rejects an unsafe column name in the SET clause', async () => {
    const repo = createBaseRepository({ pool: fakePool(), table: 'prescriptions' });
    await expect(
      repo.conditionalUpdate({ id: '1', set: { 'status = \'x\'--': 'y' } }),
    ).rejects.toThrow(/unsafe SQL identifier/);
  });

  it('refuses an update that sets nothing', async () => {
    const repo = createBaseRepository({ pool: fakePool(), table: 'prescriptions' });
    await expect(repo.conditionalUpdate({ id: '1', set: {} })).rejects.toThrow(
      /at least one column/,
    );
  });

  it('runs on the transaction client when one is given', async () => {
    const pool = fakePool([{ id: '1' }]);
    const client = { query: vi.fn().mockResolvedValue({ rows: [{ id: '1' }], rowCount: 1 }) };
    const repo = createBaseRepository({ pool, table: 'prescriptions' });

    await repo.conditionalUpdate({ id: '1', set: { status: 'confirmed' }, client });

    expect(client.query).toHaveBeenCalledTimes(1);
    expect(pool.query).not.toHaveBeenCalled();
  });
});
