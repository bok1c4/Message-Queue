import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as express from 'express';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    cors: {
      origin: true,
      credentials: true,
    },
  });
  app.use(express.json({ limit: '50mb' }));

  // Create an instance of the ConfigService
  const configService = app.get(ConfigService);

  // Retrieve the port from configuration, default to 5000 if not set
  const port = configService.get<string>('PORT') || 5000;

  // Use global validation pipe
  app.useGlobalPipes(new ValidationPipe({ transform: true }));

  // Consume notifications_queue so @EventPattern handlers receive events.
  // Must match the publisher config in RabbitMQConfigModule.
  const amqpUrl = configService.get<string>('CLOUDAMQP_URL');
  if (!amqpUrl) {
    throw new Error('CLOUDAMQP_URL is not set');
  }
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: {
      urls: [amqpUrl],
      queue: 'notifications_queue',
      queueOptions: {
        durable: true,
      },
    },
  });
  await app.startAllMicroservices();

  // Start the application
  await app.listen(port, '0.0.0.0');
}

bootstrap();
