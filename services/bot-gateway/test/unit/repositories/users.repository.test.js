import { describe, expect, it, vi } from 'vitest';
import { createUsersRepository } from '../../../src/repositories/users.repository.js';

const buildRepo = (rows = [{ id: '42', telegram_id: '99', timezone: 'Asia/Manila' }]) => {
  const pool = { query: vi.fn().mockResolvedValue({ rows, rowCount: rows.length }) };
  return { repo: createUsersRepository({ pool }), pool };
};

describe('ensure', () => {
  it('upserts on telegram_id and returns the row either way', async () => {
    const { repo, pool } = buildRepo();

    const user = await repo.ensure({ telegramId: '99', timezone: 'Asia/Manila' });

    expect(user).toEqual({ id: '42', telegram_id: '99', timezone: 'Asia/Manila' });
    const [text, params] = pool.query.mock.calls[0];
    expect(text).toContain('ON CONFLICT (telegram_id) DO UPDATE');
    expect(text).toContain('RETURNING');
    expect(params).toEqual(['99', 'Asia/Manila']);
  });

  it('does not overwrite an existing timezone on conflict', async () => {
    const { repo, pool } = buildRepo();

    await repo.ensure({ telegramId: '99', timezone: 'Asia/Manila' });

    // The no-op assignment exists only so RETURNING yields a row on
    // conflict; assigning timezone would reset a user's own choice.
    expect(pool.query.mock.calls[0][0]).toContain('SET telegram_id = EXCLUDED.telegram_id');
    expect(pool.query.mock.calls[0][0]).not.toContain('SET timezone');
  });

  it('binds the telegram id as a parameter rather than inlining it', async () => {
    const { repo, pool } = buildRepo();

    await repo.ensure({ telegramId: "99'); DROP TABLE users;--", timezone: 'Asia/Manila' });

    expect(pool.query.mock.calls[0][0]).not.toContain('DROP TABLE');
    expect(pool.query.mock.calls[0][1][0]).toBe("99'); DROP TABLE users;--");
  });
});

describe('findById', () => {
  it('reads the user by their own id', async () => {
    const { repo, pool } = buildRepo();

    const user = await repo.findById({ id: '42' });

    expect(user.timezone).toBe('Asia/Manila');
    expect(pool.query.mock.calls[0][1]).toEqual(['42']);
  });

  it('returns null when there is no such user', async () => {
    const { repo } = buildRepo([]);
    expect(await repo.findById({ id: '404' })).toBeNull();
  });
});
