import { describe, expect, it } from 'vitest';
import {
  createStocktakeSaveQueue,
  type StocktakeSaveBatch,
} from './stocktake-save-queue';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('stocktake-save-queue', () => {
  it('re-sends confirmed=true when user taps confirm while autosave is in flight (portion)', async () => {
    const queue = createStocktakeSaveQueue();
    const sent: Array<{ portionIds: string[]; confirmed: string[] }> = [];
    const first = deferred<boolean>();
    const second = deferred<boolean>();
    let callCount = 0;

    const send = (batch: StocktakeSaveBatch) => {
      callCount += 1;
      sent.push({
        portionIds: [...batch.portionIds],
        confirmed: Array.from(batch.portionConfirmed),
      });
      return callCount === 1 ? first.promise : second.promise;
    };

    // 1. User types 300 -> autosave fires (confirmed: false)
    queue.markPortionDirty('p1', false);
    const autosavePromise = queue.flush(send);
    expect(sent).toEqual([{ portionIds: ['p1'], confirmed: [] }]);

    // 2. While autosave is still in flight, user taps 「确认」
    const confirmVersion = queue.markPortionDirty('p1', true);
    const confirmPromise = queue.flush(send);

    // 3. Autosave finishes -> MUST NOT wipe out queued confirm
    first.resolve(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(sent).toEqual([
      { portionIds: ['p1'], confirmed: [] },
      { portionIds: ['p1'], confirmed: ['p1'] },
    ]);

    // 4. Confirm save finishes -> now p1 is cleanly flushed at confirmVersion
    second.resolve(true);
    const [ok1, ok2] = await Promise.all([autosavePromise, confirmPromise]);
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(queue.hasDirty()).toBe(false);
    expect(queue.getPortionVersion('p1')).toBe(confirmVersion);
  });

  it('re-sends confirmed=true when user taps confirm while autosave is in flight (line)', async () => {
    const queue = createStocktakeSaveQueue();
    const sent: Array<{ lineIds: string[]; confirmed: string[] }> = [];
    const first = deferred<boolean>();
    const second = deferred<boolean>();
    let callCount = 0;

    const send = (batch: StocktakeSaveBatch) => {
      callCount += 1;
      sent.push({
        lineIds: [...batch.lineIds],
        confirmed: Array.from(batch.lineConfirmed),
      });
      return callCount === 1 ? first.promise : second.promise;
    };

    queue.markLineDirty('l1', false);
    const autosavePromise = queue.flush(send);

    const confirmVersion = queue.markLineDirty('l1', true);
    const confirmPromise = queue.flush(send);

    first.resolve(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(sent).toEqual([
      { lineIds: ['l1'], confirmed: [] },
      { lineIds: ['l1'], confirmed: ['l1'] },
    ]);

    second.resolve(true);
    await Promise.all([autosavePromise, confirmPromise]);
    expect(queue.hasDirty()).toBe(false);
    expect(queue.getLineVersion('l1')).toBe(confirmVersion);
  });

  it('serializes back-to-back confirms on two different items without dropping the second one', async () => {
    const queue = createStocktakeSaveQueue();
    const sent: Array<{ portionIds: string[]; confirmed: string[] }> = [];
    const first = deferred<boolean>();
    const second = deferred<boolean>();
    let callCount = 0;

    const send = (batch: StocktakeSaveBatch) => {
      callCount += 1;
      sent.push({
        portionIds: [...batch.portionIds],
        confirmed: Array.from(batch.portionConfirmed),
      });
      return callCount === 1 ? first.promise : second.promise;
    };

    queue.markPortionDirty('p1', true);
    const p1Promise = queue.flush(send);

    // User rapidly confirms p2 while p1 is still saving
    queue.markPortionDirty('p2', true);
    const p2Promise = queue.flush(send);

    expect(callCount).toBe(1);

    first.resolve(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(sent).toEqual([
      { portionIds: ['p1'], confirmed: ['p1'] },
      { portionIds: ['p2'], confirmed: ['p2'] },
    ]);

    second.resolve(true);
    const [ok1, ok2] = await Promise.all([p1Promise, p2Promise]);
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(queue.hasDirty()).toBe(false);
  });

  it('detects when user edits an item while its confirm request is in flight', async () => {
    const queue = createStocktakeSaveQueue();
    const sent: Array<{ portionIds: string[]; confirmed: string[] }> = [];
    const first = deferred<boolean>();
    const second = deferred<boolean>();
    let callCount = 0;

    const send = (batch: StocktakeSaveBatch) => {
      callCount += 1;
      sent.push({
        portionIds: [...batch.portionIds],
        confirmed: Array.from(batch.portionConfirmed),
      });
      return callCount === 1 ? first.promise : second.promise;
    };

    const confirmVersion = queue.markPortionDirty('p1', true);
    const confirmPromise = queue.flush(send);

    // While confirm is in flight, user modifies the value again (back to unconfirmed)
    const editVersion = queue.markPortionDirty('p1', false);
    expect(editVersion).toBeGreaterThan(confirmVersion);

    first.resolve(true);
    await Promise.resolve();
    await Promise.resolve();

    // Follow-up save sends confirmed: false for the new edit
    expect(sent).toEqual([
      { portionIds: ['p1'], confirmed: ['p1'] },
      { portionIds: ['p1'], confirmed: [] },
    ]);

    second.resolve(true);
    await confirmPromise;
    expect(queue.getPortionVersion('p1')).toBe(editVersion);
    expect(queue.getPortionVersion('p1')).not.toBe(confirmVersion);
  });

  it('preserves dirty state and avoids duplicate retry when in-flight save fails', async () => {
    const queue = createStocktakeSaveQueue();
    const first = deferred<boolean>();
    let callCount = 0;

    const send = () => {
      callCount += 1;
      return first.promise;
    };

    const confirmVersion = queue.markPortionDirty('p1', true);
    const p1 = queue.flush(send);
    const p2 = queue.flush(send); // e.g. onHide waiting on the same save

    first.resolve(false);
    const [ok1, ok2] = await Promise.all([p1, p2]);
    expect(ok1).toBe(false);
    expect(ok2).toBe(false);
    expect(callCount).toBe(1);
    expect(queue.dirtyPortions.has('p1')).toBe(true);

    // Caller cancels failed confirm while keeping dirty quantity for retry
    queue.cancelPortionConfirm('p1', confirmVersion);
    expect(queue.pendingConfirmPortions.has('p1')).toBe(false);
    expect(queue.dirtyPortions.has('p1')).toBe(true);
  });
});
