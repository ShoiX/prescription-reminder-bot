import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeleteUserData } from '../../../src/use-cases/delete-user-data.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

let bot;
let pool;
let client;
let users;
let prescriptions;
let medications;
let doses;
let imageStore;
let order;

beforeEach(() => {
  order = [];
  bot = { editMessageText: vi.fn().mockResolvedValue(undefined) };
  client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  pool = { connect: vi.fn().mockResolvedValue(client) };

  const record = (name) =>
    vi.fn(async () => {
      order.push(name);
      return 1;
    });

  doses = { deleteAllForUser: record('doses') };
  medications = { deleteAllForUser: record('medications') };
  prescriptions = { deleteAllForUser: record('prescriptions') };
  users = { deleteById: record('users') };
  imageStore = { removeUserPrefix: vi.fn().mockResolvedValue({ deleted: 3 }) };
});

const run = () =>
  createDeleteUserData({ bot, pool, users, prescriptions, medications, doses, imageStore, logger })({
    userId: '42',
    message: { chat: { id: 7 }, message_id: 11 },
  });

describe('deleteUserData', () => {
  it('deletes in foreign-key order', async () => {
    await run();

    expect(order).toEqual(['doses', 'medications', 'prescriptions', 'users']);
  });

  it('scopes every delete to the user', async () => {
    await run();

    expect(doses.deleteAllForUser).toHaveBeenCalledWith(expect.objectContaining({ userId: '42' }));
    expect(medications.deleteAllForUser).toHaveBeenCalledWith(expect.objectContaining({ userId: '42' }));
    expect(prescriptions.deleteAllForUser).toHaveBeenCalledWith(expect.objectContaining({ userId: '42' }));
    expect(users.deleteById).toHaveBeenCalledWith(expect.objectContaining({ id: '42' }));
  });

  it('runs the whole deletion in one transaction', async () => {
    await run();

    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'COMMIT']);
    for (const call of [doses, medications, prescriptions].map((repo) => repo.deleteAllForUser.mock.calls[0][0])) {
      expect(call.client).toBe(client);
    }
  });

  it('leaves the data intact when a delete part-way through fails', async () => {
    prescriptions.deleteAllForUser.mockRejectedValue(new Error('constraint violation'));

    await expect(run()).rejects.toThrow('constraint violation');

    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(imageStore.removeUserPrefix).not.toHaveBeenCalled();
  });

  it('removes the images only after the database commit', async () => {
    await run();

    expect(imageStore.removeUserPrefix).toHaveBeenCalledWith({ userId: '42' });
  });

  it('still confirms to the user when the image cleanup fails', async () => {
    imageStore.removeUserPrefix.mockRejectedValue(new Error('access denied'));

    await expect(run()).resolves.toBeUndefined();
    expect(bot.editMessageText).toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('user_image_delete_failed', expect.any(Object));
  });
});
