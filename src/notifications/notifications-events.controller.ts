import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';
import { NotificationsService } from './notifications.service';

export interface NotificationEvent {
  userId: string;
  message: string;
  [key: string]: unknown;
}

/**
 * Consumes events from the RabbitMQ `notifications_queue` (connected in
 * main.ts) and forwards them to the SSE subscribers held by
 * NotificationsService.
 *
 * Pattern handlers must live on a controller: Nest only binds
 * @EventPattern/@MessagePattern handlers found on controllers.
 *
 * Note: subscribers are kept in memory, so an event only reaches a user whose
 * SSE connection is open on the same instance that consumed the message. With
 * several instances competing on one queue, a message can be consumed by an
 * instance the user is not connected to.
 */
@Controller()
export class NotificationsEventsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @EventPattern('improvement.deleted')
  handleImprovementDeleted(@Payload() data: NotificationEvent) {
    this.forward('improvement.deleted', data);
  }

  @EventPattern('plan.expired')
  handlePlanExpired(@Payload() data: NotificationEvent) {
    this.forward('plan.expired', data);
  }

  private forward(pattern: string, data: NotificationEvent) {
    if (!data?.userId) {
      console.warn(`Received ${pattern} event without userId, ignoring`);
      return;
    }
    console.log(`Received ${pattern} for user ${data.userId}: ${data.message}`);
    this.notificationsService.notifySubscribers(data.userId, data);
  }
}
