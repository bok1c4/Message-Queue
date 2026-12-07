import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter } from 'events';
import { Response } from 'express';
import { NotificationsModule } from './notifications.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsEventsController } from './notifications-events.controller';
import { NotificationsService } from './notifications.service';

class FakeSseResponse extends EventEmitter {
  written: string[] = [];
  setHeader = jest.fn();
  flushHeaders = jest.fn();
  end = jest.fn();
  write(chunk: string) {
    this.written.push(chunk);
    return true;
  }
}

describe('NotificationsEventsController', () => {
  let moduleRef: TestingModule;
  let eventsController: NotificationsEventsController;
  let sseController: NotificationsController;
  let openStreams: FakeSseResponse[];

  const openStream = (userId: string) => {
    const res = new FakeSseResponse();
    sseController.sendEvents(userId, res as unknown as Response);
    openStreams.push(res);
    return res;
  };

  beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    moduleRef = await Test.createTestingModule({
      imports: [NotificationsModule],
    }).compile();
    eventsController = moduleRef.get(NotificationsEventsController);
    sseController = moduleRef.get(NotificationsController);
    openStreams = [];
  });

  afterEach(async () => {
    // Closing clears the keep-alive interval and unsubscribes.
    openStreams.forEach((res) => res.emit('close'));
    await moduleRef.close();
    jest.restoreAllMocks();
  });

  it('shares one NotificationsService instance with the SSE controller', () => {
    const service = moduleRef.get(NotificationsService);
    expect((eventsController as any).notificationsService).toBe(service);
    expect((sseController as any).notificationsService).toBe(service);
  });

  it.each([
    ['improvement.deleted', 'handleImprovementDeleted'],
    ['plan.expired', 'handlePlanExpired'],
  ] as const)(
    'writes a %s event to the open SSE stream of that user only',
    (_pattern, handler) => {
      const target = openStream('user-1');
      const other = openStream('user-2');
      const event = { userId: 'user-1', message: 'hello' };

      eventsController[handler](event);

      expect(target.written).toEqual([`data: ${JSON.stringify(event)}\n\n`]);
      expect(other.written).toEqual([]);
    },
  );

  it('stops delivering after the SSE stream closes', () => {
    const res = openStream('user-1');
    res.emit('close');

    eventsController.handlePlanExpired({ userId: 'user-1', message: 'late' });

    expect(res.written).toEqual([]);
  });

  it('ignores events without a userId', () => {
    const res = openStream('user-1');

    eventsController.handlePlanExpired({ message: 'no user' } as any);

    expect(res.written).toEqual([]);
  });
});
