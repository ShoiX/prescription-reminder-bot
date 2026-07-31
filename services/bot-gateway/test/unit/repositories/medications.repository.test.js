import { describe, expect, it, vi } from 'vitest';
import { createMedicationsRepository } from '../../../src/repositories/medications.repository.js';

const schedule = { v: 1, kind: 'fixed_times', times: ['08:00', '20:00'] };

const buildRepo = (rowCount = 2) => {
  const client = { query: vi.fn().mockResolvedValue({ rows: [{ id: '1' }, { id: '2' }], rowCount }) };
  const pool = { query: vi.fn() };
  return { repo: createMedicationsRepository({ pool }), client, pool };
};

const rows = [
  { medicine: 'Amoxicillin 500mg', sig: '1 tablet twice daily', schedule, startsOn: '2026-07-30', endsOn: '2026-08-05' },
  { medicine: 'Ibuprofen 400mg', sig: '1 tablet as needed', schedule, startsOn: '2026-07-30', endsOn: null },
];

describe('createMany', () => {
  it('writes one row per medication in a single statement', async () => {
    const { repo, client } = buildRepo();

    const result = await repo.createMany({ client, userId: '42', prescriptionId: '123', rows });

    expect(result).toEqual({ count: 2 });
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it('generates only positional placeholders, never inlined values', async () => {
    const { repo, client } = buildRepo();

    await repo.createMany({ client, userId: '42', prescriptionId: '123', rows });

    const [text, params] = client.query.mock.calls[0];
    expect(text).toContain('($1, $2, $3, $4, $5::jsonb, $6, $7)');
    expect(text).toContain('($8, $9, $10, $11, $12::jsonb, $13, $14)');
    expect(text).not.toContain('Amoxicillin');
    expect(params).toHaveLength(14);
  });

  it('passes the schedule as JSON text bound to a parameter', async () => {
    const { repo, client } = buildRepo();

    await repo.createMany({ client, userId: '42', prescriptionId: '123', rows });

    const params = client.query.mock.calls[0][1];
    expect(params[4]).toBe(JSON.stringify(schedule));
    expect(JSON.parse(params[4]).times).toEqual(['08:00', '20:00']);
  });

  it('scopes every row to the user and prescription it belongs to', async () => {
    const { repo, client } = buildRepo();

    await repo.createMany({ client, userId: '42', prescriptionId: '123', rows });

    const params = client.query.mock.calls[0][1];
    expect(params.slice(0, 2)).toEqual(['42', '123']);
    expect(params.slice(7, 9)).toEqual(['42', '123']);
  });

  it('writes nothing when no medications were selected', async () => {
    const { repo, client } = buildRepo();

    expect(await repo.createMany({ client, userId: '42', prescriptionId: '123', rows: [] })).toEqual({
      count: 0,
    });
    expect(client.query).not.toHaveBeenCalled();
  });
});
