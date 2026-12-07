import { Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsEventsController } from './notifications-events.controller';

@Module({
  controllers: [NotificationsController, NotificationsEventsController],
  providers: [NotificationsService],
})
export class NotificationsModule {}
