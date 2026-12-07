import { Injectable } from '@nestjs/common';

type Subscriber = (event: any) => void;

@Injectable()
export class NotificationsService {
  private subscribers: { [key: string]: Subscriber[] } = {};

  subscribe(userId: string, subscriber: Subscriber) {
    if (!this.subscribers[userId]) {
      this.subscribers[userId] = [];
    }
    this.subscribers[userId].push(subscriber);
    console.log(`User ${userId} subscribed`);
  }

  unsubscribe(userId: string, subscriber: Subscriber) {
    if (this.subscribers[userId]) {
      this.subscribers[userId] = this.subscribers[userId].filter(
        (sub) => sub !== subscriber,
      );
      console.log(`User ${userId} unsubscribed`);
    }
  }

  notifySubscribers(userId: string, event: any) {
    if (this.subscribers[userId]) {
      this.subscribers[userId].forEach((subscriber) => {
        console.log(
          `Notifying user ${userId} of event: ${JSON.stringify(event)}`,
        );
        subscriber(event);
      });
    }
  }
}
