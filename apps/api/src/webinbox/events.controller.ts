import {
  type BeforeApplicationShutdown,
  Controller,
  Get,
  Headers,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InboxEventRecordSchema } from '@agentcore/shared';
import type { AppEnvironment } from '../config/environment.js';
import { runWithTenant } from '../persistence/tenant-context.js';
import { SessionGuard, type InboxRequest } from './session.guard.js';
import { InboxEventBus } from './inbox-event-bus.js';
import { InboxEventsService, parseEventId } from './inbox-events.service.js';
import { SessionService } from './session.service.js';

interface StreamResponse {
  writeHead(status: number, headers: Record<string, string>): void;
  write(chunk: string): boolean;
  end(): void;
  on(event: 'close', listener: () => void): void;
  once(event: 'drain', listener: () => void): void;
  off(event: 'drain', listener: () => void): void;
}

/** Safety net in case a bus signal is missed (the database stays the truth). */
const FALLBACK_POLL_MS = 5000;
const HEARTBEAT_MS = 15_000;
const MAX_STREAMS_PER_OPERATOR = 5;
/** Bound application-level buffering when an SSE client cannot keep up. */
const MAX_PENDING_STREAM_BYTES = 256 * 1024;

/** Opens streams per operator; a plain counter, one process (ADR 020). */
const open = new Map<string, number>();

/** Open streams of one operator in this process (tests, metrics). */
export function openStreams(tenantId: string, operatorId: string): number {
  return open.get(`${tenantId}:${operatorId}`) ?? 0;
}

/** How to end each open stream of this process (AUD-06). */
const ends = new Set<() => void>();

@Controller('api/v1/events')
@UseGuards(SessionGuard)
export class EventsController implements BeforeApplicationShutdown {
  constructor(
    private readonly events: InboxEventsService,
    private readonly bus: InboxEventBus,
    private readonly config: ConfigService<AppEnvironment, true>,
    private readonly sessions: SessionService,
  ) {}

  /**
   * AUD-06: Nest closes the HTTP server after this hook and waits for open
   * connections, so end every stream first; browsers reconnect with
   * Last-Event-ID to the next process. Safe to call twice.
   */
  beforeApplicationShutdown(): void {
    for (const end of [...ends]) end();
  }

  /**
   * Server-sent events for the operator's tenant. A reconnect sends
   * Last-Event-ID (or ?lastEventId) and receives everything after it; if
   * pruned events cannot be replayed the stream sends `resync` and the
   * client refetches over REST.
   */
  @Get()
  async stream(
    @Req() request: InboxRequest,
    @Res() response: StreamResponse,
    @Headers('last-event-id') header: string | undefined,
    @Query('lastEventId') query: string | undefined,
  ): Promise<void> {
    const principal = request.principal!;
    const key = `${principal.tenantId}:${principal.operatorId}`;
    if ((open.get(key) ?? 0) >= MAX_STREAMS_PER_OPERATOR) {
      response.writeHead(429, { 'content-type': 'application/json' });
      response.write(JSON.stringify({ code: 'TOO_MANY_STREAMS' }));
      response.end();
      return;
    }
    open.set(key, (open.get(key) ?? 0) + 1);
    // Cleanup is registered before any await: a client that disconnects while
    // the stream is being set up must still release its slot, its bus
    // subscription and its timers (they are created only if still open).
    let closed = false;
    let blocked = false;
    let pendingBytes = 0;
    const pendingFrames: string[] = [];
    let drainListener: (() => void) | undefined;
    const subscription: { off?: () => void } = {};
    const timers: ReturnType<typeof setInterval>[] = [];
    let released = false;
    const release = (): void => {
      closed = true;
      if (released) return;
      released = true;
      ends.delete(terminate);
      subscription.off?.();
      if (drainListener) response.off('drain', drainListener);
      pendingFrames.length = 0;
      pendingBytes = 0;
      for (const timer of timers) clearInterval(timer);
      const left = (open.get(key) ?? 1) - 1;
      if (left <= 0) open.delete(key);
      else open.set(key, left);
    };
    const terminate = (): void => {
      if (closed) return;
      release();
      response.end();
    };
    ends.add(terminate);
    const validateSession = async (): Promise<boolean> => {
      try {
        if (await this.sessions.isSessionActive(principal)) return true;
      } catch {
        // A session that cannot be revalidated must not receive more events.
      }
      terminate();
      return false;
    };
    response.on('close', release);
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const resume = parseEventId(header) ?? parseEventId(query);
    let cursor = resume ?? (await this.events.latestId(principal.tenantId));
    if (closed) return;
    let busy = false;
    let again = false;

    const flushPending = (): void => {
      if (closed || blocked) return;
      while (pendingFrames.length > 0) {
        const frame = pendingFrames.shift()!;
        pendingBytes -= Buffer.byteLength(frame);
        try {
          if (!response.write(frame)) {
            blocked = true;
            const onDrain = (): void => {
              drainListener = undefined;
              blocked = false;
              flushPending();
            };
            drainListener = onDrain;
            response.once('drain', onDrain);
            return;
          }
        } catch {
          terminate();
          return;
        }
      }
    };

    const send = (frame: string): void => {
      if (closed) return;
      if (blocked || pendingFrames.length > 0) {
        const bytes = Buffer.byteLength(frame);
        if (pendingBytes + bytes > MAX_PENDING_STREAM_BYTES) {
          // Disconnect a persistently slow consumer. Its Last-Event-ID lets it
          // replay missed events from the durable database feed on reconnect.
          terminate();
          return;
        }
        pendingFrames.push(frame);
        pendingBytes += bytes;
        return;
      }
      try {
        if (!response.write(frame)) {
          blocked = true;
          const onDrain = (): void => {
            drainListener = undefined;
            blocked = false;
            flushPending();
          };
          drainListener = onDrain;
          response.once('drain', onDrain);
        }
      } catch {
        terminate();
      }
    };
    send('retry: 3000\n\n');

    const readEvents = async (): Promise<void> => {
      if (!(await validateSession()) || closed) return;
      const { events, gap } = await this.events.after(
        principal.tenantId,
        cursor,
      );
      if (closed || (!gap && events.length === 0)) return;
      // The session can be revoked while the database read is in flight.
      if (!(await validateSession())) return;
      if (gap) send(`event: resync\ndata: {}\n\n`);
      for (const event of events) {
        if (closed) break;
        const parsed = InboxEventRecordSchema.safeParse(event);
        if (!parsed.success) {
          // Unknown or malformed persisted events must not reach the
          // browser. Advance the cursor and force a REST resync so one
          // poison row cannot block every later event on this stream.
          const invalidId = parseEventId(event.id);
          if (invalidId !== undefined) {
            send(`id: ${invalidId}\nevent: resync\ndata: {}\n\n`);
            cursor = invalidId;
          } else {
            send('event: resync\ndata: {}\n\n');
          }
          continue;
        }
        const { id, type, ...ids } = parsed.data;
        send(`id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(ids)}\n\n`);
        cursor = BigInt(id);
      }
    };
    const poll = async (): Promise<void> => {
      if (closed || busy) return;
      busy = true;
      try {
        // The shared bus runs outside the request's tenant context.
        await runWithTenant(principal.tenantId, readEvents);
      } catch {
        // Failed event reads are retried on the next tick.
      } finally {
        busy = false;
        if (again) {
          again = false;
          void poll();
        }
      }
    };
    // The bus wakes this stream when its tenant has new events; the stream
    // always reads the events themselves from its own cursor in the database.
    const wake = (): void => {
      if (busy) again = true;
      else void poll();
    };
    const off = await this.bus.subscribe(principal.tenantId, wake);
    if (closed) {
      off();
      return;
    }
    subscription.off = off;
    timers.push(setInterval(() => void poll(), FALLBACK_POLL_MS));
    timers.push(setInterval(() => send(': keep-alive\n\n'), HEARTBEAT_MS));
    // Recycle the connection (with jitter) so no proxy holds it forever.
    const maxMs = this.config.get('INBOX_STREAM_MAX_MS', { infer: true });
    timers.push(
      setTimeout(
        terminate,
        maxMs + Math.floor(Math.random() * Math.min(maxMs / 10, 30_000)),
      ),
    );
    // Catch up from the cursor now that the bus is listening.
    await poll();
  }
}
