import { describe, expect, it, vi } from 'vitest';
import { withTransaction } from '../src/transaction.js';

const fakePool = () => {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  return { pool: { connect: vi.fn().mockResolvedValue(client) }, client };
};

describe('withTransaction', () => {
  it('commits and releases on success', async () => {
    const { pool, client } = fakePool();

    const result = await withTransaction(pool, async () => 'done');

    expect(result).toBe('done');
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back, releases, and rethrows on failure', async () => {
    const { pool, client } = fakePool();

    await expect(withTransaction(pool, async () => { throw new Error('boom'); })).rejects.toThrow('boom');

    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('surfaces the original error even when the rollback itself fails', async () => {
    const { pool, client } = fakePool();
    client.query.mockImplementation((sql) =>
      sql === 'ROLLBACK' ? Promise.reject(new Error('connection lost')) : Promise.resolve({ rows: [] }),
    );

    await expect(withTransaction(pool, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('hands the transaction client to the callback', async () => {
    const { pool, client } = fakePool();

    await withTransaction(pool, async (txClient) => {
      expect(txClient).toBe(client);
    });
  });
});
