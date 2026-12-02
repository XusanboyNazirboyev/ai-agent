import { EventEmitter } from 'node:events';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import {
  currentTenant,
  runWithoutTenant,
} from '../persistence/tenant-context.js';
import { EventsController } from './events.controller.js';
import type { InboxEventsService } from './inbox-events.service.js';
import type { InboxRequest } from './session.guard.js';

const tenantId = '00000000-0000-4000-8000-000000000001';
const empty = { events: [], gap: false };
const event = {
  id: '1',
  type: 'conversation.updated',
  conversationId: '00000000-0000-4000-8000-000000000002',
  handoverId: null,
  messageId: null,
};

class FakeResponse extends EventEmitter {
  readonly writeHead = vi.fn();
  readonly write = vi.fn(() => true);
  readonly end = vi.fn(() => this.emit('close'));
}

function fixture(): {
  controller: EventsController;
  read: Mock<InboxEventsService['after']>;
  isSessionActive: Mock<() => Promise<boolean>>;
  response: FakeResponse;
  open: () => Promise<void>;
  wake: () => void;
} {
  const read = vi.fn<InboxEventsService['after']>().mockResolvedValue(empty);
  const isSessionActive = vi
    .fn<() => Promise<boolean>>()
    .mockResolvedValue(true);
  const response = new FakeResponse();
  let listener: (() => void) | undefined;
  const controller = new EventsController(
    { after: read } as never,
    {
      subscribe: (_tenantId: string, wake: () => void): Promise<() => void> => {
        listener = wake;
        return Promise.resolve(() => {
          listener = undefined;
        });
      },
    } as never,
    { get: () => 60_000 } as never,
    { isSessionActive } as never,
  );
  const request: InboxRequest = {
    headers: {},
    method: 'GET',
    principal: {
      tenantId,
      operatorId: 'operator',
      role: 'OPERATOR',
      sessionId: 'session',
    },
  };
  return {
    controller,
    read,
    isSessionActive,
    response,
    open: (): Promise<void> =>
      controller.stream(request, response, '0', undefined),
    wake: (): void => runWithoutTenant(() => listener?.()),
  };
}

describe('Inbox SSE polling', () => {
  let stream: ReturnType<typeof fixture>;

  beforeEach(() => {
    vi.useFakeTimers();
    stream = fixture();
  });

  afterEach(() => {
    stream.controller.beforeApplicationShutdown();
    vi.useRealTimers();
  });

  it('validates once on empty polls and checks for revocation even without events', async () => {
    await stream.open();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(stream.read).toHaveBeenCalledTimes(2);
    expect(stream.isSessionActive).toHaveBeenCalledTimes(2);

    stream.isSessionActive.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(stream.response.end).toHaveBeenCalledOnce();
    expect(stream.read).toHaveBeenCalledTimes(2);
  });

  it.each([
    { events: [event], gap: false },
    { events: [], gap: true },
  ])('revalidates before sending events or a resync', async (batch) => {
    stream.read.mockImplementationOnce(async () => {
      stream.isSessionActive.mockResolvedValue(false);
      return batch;
    });

    await stream.open();

    expect(stream.isSessionActive).toHaveBeenCalledTimes(2);
    expect(stream.response.write.mock.calls).toEqual([['retry: 3000\n\n']]);
    expect(stream.response.end).toHaveBeenCalledOnce();
  });

  it('runs bus-triggered reads with the authenticated tenant context', async () => {
    await stream.open();
    const seenTenants: (string | null)[] = [];
    stream.read.mockImplementationOnce(async () => {
      seenTenants.push(currentTenant());
      return empty;
    });

    stream.wake();
    await vi.advanceTimersByTimeAsync(0);

    expect(seenTenants).toEqual([tenantId]);
  });

  it('handles a bus wake received during a fallback poll without waiting another interval', async () => {
    await stream.open();
    let resolvePending: (value: typeof empty) => void = () => undefined;
    stream.read.mockReturnValueOnce(
      new Promise<typeof empty>((resolve) => (resolvePending = resolve)),
    );
    await vi.advanceTimersByTimeAsync(5_000);
    stream.wake();
    expect(stream.read).toHaveBeenCalledTimes(2);

    resolvePending(empty);
    await vi.advanceTimersByTimeAsync(0);

    expect(stream.read).toHaveBeenCalledTimes(3);
  });
});
