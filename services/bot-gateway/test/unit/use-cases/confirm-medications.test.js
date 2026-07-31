import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESCRIPTION_STATUS } from '@prescription-bot/shared-schemas';
import { createConfirmMedications } from '../../../src/use-cases/confirm-medications.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const SCHEDULE = {
  v: 1,
  kind: 'fixed_times',
  times: ['08:00', '20:00'],
  dose: { amount: 1, unit: 'tablet' },
  food: 'after_meal',
  duration: { kind: 'days', value: 7 },
};

const rowFor = (selection = [0, 1]) => ({
  id: '123',
  user_id: '42',
  image_key: 'prescriptions/42/photo.jpg',
  status: PRESCRIPTION_STATUS.CONFIRMED,
  raw_extraction: {
    envelope: {
      status: 'ok',
      medications: [
        { medicine: 'Amoxicillin 500mg', schedule: SCHEDULE },
        { medicine: 'Ibuprofen 400mg', schedule: { v: 1, kind: 'as_needed' } },
      ],
    },
    selection,
  },
});

let bot;
let pool;
let prescriptions;
let medications;
let users;
let imageStore;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-07-30T04:00:00.000Z'));

  bot = { editMessageText: vi.fn().mockResolvedValue(undefined) };
  pool = {
    connect: vi.fn().mockResolvedValue({ query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() }),
  };
  prescriptions = { transitionStatus: vi.fn().mockResolvedValue(rowFor()) };
  medications = { createMany: vi.fn().mockResolvedValue({ count: 2 }) };
  users = { findById: vi.fn().mockResolvedValue({ id: '42', timezone: 'Asia/Manila' }) };
  imageStore = { remove: vi.fn().mockResolvedValue(undefined) };
});

const run = (message = { chat: { id: 7 }, message_id: 11 }) =>
  createConfirmMedications({ bot, pool, prescriptions, medications, users, imageStore, logger })({
    prescriptionId: '123',
    userId: '42',
    message,
  });

describe('confirmMedications', () => {
  it('claims the prescription scoped to the user before writing anything', async () => {
    await run();

    expect(prescriptions.transitionStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        id: '123',
        userId: '42',
        from: PRESCRIPTION_STATUS.AWAITING_CONFIRMATION,
        to: PRESCRIPTION_STATUS.CONFIRMED,
      }),
    );
  });

  it('writes nothing when the row is not this user’s, or was already handled', async () => {
    prescriptions.transitionStatus.mockResolvedValue(null);

    expect(await run()).toEqual({ saved: false, reason: 'already_handled' });
    expect(medications.createMany).not.toHaveBeenCalled();
    expect(imageStore.remove).not.toHaveBeenCalled();
  });

  it('persists the schedule byte-identically, so wall-clock times survive', async () => {
    await run();

    const { rows } = medications.createMany.mock.calls[0][0];
    expect(rows[0].schedule).toEqual(SCHEDULE);
    expect(rows[0].schedule.times).toEqual(['08:00', '20:00']);
  });

  it('stores a sig matching exactly what the user was shown', async () => {
    await run();

    const { rows } = medications.createMany.mock.calls[0][0];
    expect(rows[0].sig).toBe('1 tablet at 08:00 and 20:00, after meals, for 7 days');
  });

  it('computes starts_on in the user’s timezone, not the server’s', async () => {
    // 04:00 UTC is already 30 July midday in Manila; both agree here, so
    // use an instant where they differ to make the point.
    vi.setSystemTime(new Date('2026-07-30T20:30:00.000Z'));

    await run();

    const { rows } = medications.createMany.mock.calls[0][0];
    expect(rows[0].startsOn).toBe('2026-07-31');
  });

  it('derives ends_on inclusively from a days duration', async () => {
    await run();

    const { rows } = medications.createMany.mock.calls[0][0];
    expect(rows[0].startsOn).toBe('2026-07-30');
    expect(rows[0].endsOn).toBe('2026-08-05');
  });

  it('leaves ends_on null for an open-ended schedule', async () => {
    await run();

    const { rows } = medications.createMany.mock.calls[0][0];
    expect(rows[1].endsOn).toBeNull();
  });

  it('saves only the medications the user left selected', async () => {
    prescriptions.transitionStatus.mockResolvedValue(rowFor([1]));

    await run();

    const { rows } = medications.createMany.mock.calls[0][0];
    expect(rows).toHaveLength(1);
    expect(rows[0].medicine).toBe('Ibuprofen 400mg');
  });

  it('saves nothing when the selection is empty', async () => {
    prescriptions.transitionStatus.mockResolvedValue(rowFor([]));

    expect(await run()).toEqual({ saved: false, reason: 'empty_selection' });
    expect(medications.createMany).not.toHaveBeenCalled();
  });

  it('deletes the image once the medications are committed', async () => {
    await run();

    expect(imageStore.remove).toHaveBeenCalledWith({ imageKey: 'prescriptions/42/photo.jpg' });
  });

  it('still reports success when deleting the image fails', async () => {
    imageStore.remove.mockRejectedValue(new Error('access denied'));

    expect(await run()).toEqual({ saved: true });
  });

  it('replaces the keyboard with a plain summary so it cannot be tapped again', async () => {
    await run();

    const [text, options] = bot.editMessageText.mock.calls[0];
    expect(text).toContain('Saved 2 medications');
    expect(options.reply_markup).toBeUndefined();
  });
});
