import { describe, expect, it, vi } from 'vitest';
import { BaseWorkerContext } from './BaseWorkerContext.js';
import { RecordDetailWorkerContext } from './RecordDetailWorkerContext.js';
import { WorkerManager } from '../WorkerManager.js';
import { WorkerPromise } from '../workers/WorkerPromise.js';
import {
  handleCommonResponse,
  openCreateRelatedRecordHandler,
  openLogActivityHandler,
  openScheduleActivityHandler,
} from '../workers/util.js';
import type { Instance, WorkerContextArgs } from '../types/contexts.js';
import type {
  OnShowCreateRelatedRecordModalFn,
  OnShowLogActivityModalFn,
  OnShowScheduleActivityModalFn,
} from '../types/modals.js';

interface Handlers {
  onShowLogActivityModal?: OnShowLogActivityModalFn;
  onShowScheduleActivityModal?: OnShowScheduleActivityModalFn;
  onShowCreateRelatedRecordModal?: OnShowCreateRelatedRecordModalFn;
}

// Connects a worker-side context to a host-side WorkerManager in memory, so a call
// travels context -> request message -> host handler -> response message -> context.
const connect = <T extends BaseWorkerContext>(
  handlers: Handlers,
  Context: new (args: WorkerContextArgs & Record<string, unknown>) => T,
  extraArgs: Record<string, unknown> = {},
): T => {
  const promises = new WorkerPromise({});

  const worker = {
    onmessage: null as ((e: MessageEvent) => void) | null,
    postMessage: (message: string) => {
      const { action } = JSON.parse(message) as { action: string };
      handleCommonResponse(action, { data: message } as MessageEvent<string>, promises);
    },
  };

  new WorkerManager({
    worker: worker as unknown as Worker,
    done: () => undefined,
    sessionData: {},
    pluginComponentId: 'test-plugin',
    onShowCreateRecordModal: undefined,
    onShowCreateRelatedRecordModal: handlers.onShowCreateRelatedRecordModal,
    onShowLogActivityModal: handlers.onShowLogActivityModal,
    onShowScheduleActivityModal: handlers.onShowScheduleActivityModal,
    appPath: '',
  });

  const instance = {
    postMessage: (message: string) => {
      worker.onmessage?.({ data: message } as MessageEvent);
    },
  } as unknown as Instance;

  return new Context({
    kizenRequest: () => vi.fn(),
    instance,
    openLogActivity: openLogActivityHandler(instance, promises),
    openScheduleActivity: openScheduleActivityHandler(instance, promises),
    openCreateRelatedRecord: openCreateRelatedRecordHandler(instance, promises),
    ...extraArgs,
  } as unknown as WorkerContextArgs & Record<string, unknown>);
};

const RECORD = { entityId: 'entity-1', objectId: 'object-1' };

describe('this.openLogActivityModal', () => {
  it('passes the activity and record to the host and resolves with its result', async () => {
    const result = { canceled: false, activity: { id: 'logged-1' } };
    const handler = vi.fn<OnShowLogActivityModalFn>((_, __, cb) => {
      cb(result);
    });

    const context = connect({ onShowLogActivityModal: handler }, BaseWorkerContext);

    await expect(context.openLogActivityModal('activity-1', RECORD)).resolves.toEqual(result);
    expect(handler).toHaveBeenCalledWith('activity-1', RECORD, expect.any(Function));
  });

  it('sends no record when none is passed', async () => {
    const handler = vi.fn<OnShowLogActivityModalFn>((_, __, cb) => {
      cb({ canceled: true, activity: null });
    });

    await connect({ onShowLogActivityModal: handler }, BaseWorkerContext).openLogActivityModal(
      'activity-1',
    );

    expect(handler).toHaveBeenCalledWith('activity-1', undefined, expect.any(Function));
  });

  it('defaults to the current record on record detail', async () => {
    const handler = vi.fn<OnShowLogActivityModalFn>((_, __, cb) => {
      cb({ canceled: true, activity: null });
    });
    const context = connect({ onShowLogActivityModal: handler }, RecordDetailWorkerContext, {
      entityId: 'current-entity',
      objectId: 'current-object',
    });

    await context.openLogActivityModal('activity-1');
    expect(handler).toHaveBeenLastCalledWith(
      'activity-1',
      { entityId: 'current-entity', objectId: 'current-object' },
      expect.any(Function),
    );

    await context.openLogActivityModal('activity-1', RECORD);
    expect(handler).toHaveBeenLastCalledWith('activity-1', RECORD, expect.any(Function));
  });

  it.each([
    ['no activity id', [undefined]],
    ['an empty activity id', ['']],
    ['a record without an objectId', ['activity-1', { entityId: 'entity-1' }]],
    ['a null record', ['activity-1', null]],
  ] as const)('rejects %s without calling the host', async (_, args) => {
    const handler = vi.fn<OnShowLogActivityModalFn>();
    const context = connect({ onShowLogActivityModal: handler }, BaseWorkerContext);

    await expect(
      (context.openLogActivityModal as (...a: unknown[]) => Promise<unknown>)(...args),
    ).rejects.toThrow(TypeError);
    expect(handler).not.toHaveBeenCalled();
  });

  it('rejects instead of hanging when the host has no handler', async () => {
    await expect(connect({}, BaseWorkerContext).openLogActivityModal('activity-1')).rejects.toThrow(
      'openLogActivityModal is not supported on this surface',
    );
  });
});

describe('this.openScheduleActivityModal', () => {
  it('passes the activity and record to the host and resolves with its result', async () => {
    const result = { canceled: false, scheduledActivity: { id: 'scheduled-1' } };
    const handler = vi.fn<OnShowScheduleActivityModalFn>((_, __, cb) => {
      cb(result);
    });

    const context = connect({ onShowScheduleActivityModal: handler }, BaseWorkerContext);

    await expect(context.openScheduleActivityModal('activity-1', RECORD)).resolves.toEqual(result);
    expect(handler).toHaveBeenCalledWith('activity-1', RECORD, expect.any(Function));
  });

  it('lets the user choose the activity when none is passed', async () => {
    const handler = vi.fn<OnShowScheduleActivityModalFn>((_, __, cb) => {
      cb({ canceled: true, scheduledActivity: null });
    });

    await connect(
      { onShowScheduleActivityModal: handler },
      BaseWorkerContext,
    ).openScheduleActivityModal();

    expect(handler).toHaveBeenCalledWith(undefined, undefined, expect.any(Function));
  });

  it('defaults to the current record on record detail', async () => {
    const handler = vi.fn<OnShowScheduleActivityModalFn>((_, __, cb) => {
      cb({ canceled: true, scheduledActivity: null });
    });
    const context = connect({ onShowScheduleActivityModal: handler }, RecordDetailWorkerContext, {
      entityId: 'current-entity',
      objectId: 'current-object',
    });

    await context.openScheduleActivityModal();
    expect(handler).toHaveBeenLastCalledWith(
      undefined,
      { entityId: 'current-entity', objectId: 'current-object' },
      expect.any(Function),
    );

    await context.openScheduleActivityModal('activity-1', RECORD);
    expect(handler).toHaveBeenLastCalledWith('activity-1', RECORD, expect.any(Function));
  });

  it.each([
    ['an empty activity id', ['']],
    ['a non-string activity id', [42]],
    ['a record without an objectId', ['activity-1', { entityId: 'entity-1' }]],
    ['a null record', [undefined, null]],
  ] as const)('rejects %s without calling the host', async (_, args) => {
    const handler = vi.fn<OnShowScheduleActivityModalFn>();
    const context = connect({ onShowScheduleActivityModal: handler }, BaseWorkerContext);

    await expect(
      (context.openScheduleActivityModal as (...a: unknown[]) => Promise<unknown>)(...args),
    ).rejects.toThrow(TypeError);
    expect(handler).not.toHaveBeenCalled();
  });

  it('rejects instead of hanging when the host has no handler', async () => {
    await expect(connect({}, BaseWorkerContext).openScheduleActivityModal()).rejects.toThrow(
      'openScheduleActivityModal is not supported on this surface',
    );
  });
});

describe('this.openCreateRelatedRecordModal', () => {
  it('resolves with the host result when a handler is wired', async () => {
    const result = { canceled: false, entity: { id: 'new-1' } };
    const handler = vi.fn<OnShowCreateRelatedRecordModalFn>((_, __, cb) => {
      cb(result);
    });

    await expect(
      connect(
        { onShowCreateRelatedRecordModal: handler },
        BaseWorkerContext,
      ).openCreateRelatedRecordModal('object-2', 'entity-1'),
    ).resolves.toEqual(result);
  });

  it('rejects with a needs-a-record error instead of hanging when no handler is wired', async () => {
    await expect(
      connect({}, BaseWorkerContext).openCreateRelatedRecordModal('object-2', 'entity-1'),
    ).rejects.toThrow('openCreateRelatedRecordModal needs a record');
  });
});
