# Message-Queue

NestJS service that runs scheduled jobs on PostgreSQL and publishes their events to RabbitMQ.

`backend` · `NestJS` `PostgreSQL` `RabbitMQ` · [bok1c4.com](https://bok1c4.com/#work)

## What it is

Message-Queue is a small NestJS service that runs scheduled background jobs against a PostgreSQL database and publishes events to RabbitMQ. It has three jobs: it deletes "improvement" records older than 24 hours, it deactivates subscription plans that were canceled and have reached their renewal date, and it resets each user's allowance of free improvements. When it deletes an improvement or expires a plan, it publishes an event (`improvement.deleted` or `plan.expired`) to the RabbitMQ queue `notifications_queue`. It also has a Server-Sent Events (SSE) endpoint, `GET /notifications/sse`, meant to push those events to a user's browser. The service does not create users, plans or improvements; another application writes that data (inferred: nothing in this repository creates those records).

It is one of the three repositories of Insightify: the [Insightify](https://github.com/bok1c4/Insightify) web app owns the database schema, writes the users, improvements and plans, and consumes `notifications_queue` in its `/api/notifications` route; [website-scraper](https://github.com/bok1c4/website-scraper) takes the page screenshots.

## How it works

### Components

All code is in `src/`. `AppModule` (`src/app.module.ts`) turns on scheduling with `ScheduleModule.forRoot()` and imports the feature modules below.

| Module | Main class | What it does |
| --- | --- | --- |
| `ImprovementsTasksModule` | `ImprovementsTasksService` | `deleteOldImprovements()`, every 6 hours |
| `PlanTasksModule` | `PlanTasksService` | `lookForPlanCancelation()`, every hour |
| `UserTasksModule` | `UserTasksService` | `resetFreeImprovement()`, every hour |
| `RabbitMQConfigModule` | `RabbitMQPublisherService` | RabbitMQ client and `publishNotification()` |
| `NotificationsModule` | `NotificationsController`, `NotificationsService` | SSE endpoint and an in-memory list of subscribers per user |
| (root) | `PrismaService` | `PrismaClient` that connects when its module starts |
| (root) | `AppController` | `GET /` returns `Hello World!` (NestJS starter code) |

### Data store

PostgreSQL, through Prisma. The schema is `prisma/schema.prisma`. It has four models: `User`, `Improvement`, `Plan` and `Card`. The jobs use three of them:

- `Improvement`: `createdAt` decides when it is deleted.
- `Plan`: `canceledAt`, `renewsAt` and `isActive` decide when it expires. The other fields mirror a Gumroad sale and subscription (inferred from names such as `gumroadFee`, `saleId` and `subscriptionId`).
- `User`: `daily_free_improvements` and `free_improvement_lastTime_used` hold the free allowance.

There is no `prisma/migrations` folder, so this repository does not own the database schema (inferred: the application that writes the data probably does).

### The scheduled jobs

1. **`deleteOldImprovements`** (`@Cron(CronExpression.EVERY_6_HOURS)`). Loads every `Improvement` with `createdAt` at least 24 hours ago. For each one, it deletes the row and then publishes `improvement.deleted` with `{ userId, message }`.
2. **`lookForPlanCancelation`** (`@Cron(CronExpression.EVERY_HOUR)`). Loads every `Plan` where `canceledAt` is not null. For each plan whose `renewsAt` is set and is now or in the past, it sets `isActive = false` and `renewsAt = null`, then publishes `plan.expired` with `{ userId, message }`. Errors are caught and logged.
3. **`resetFreeImprovement`** (`@Cron(CronExpression.EVERY_HOUR)`). Finds users whose `free_improvement_lastTime_used` is at least 6 hours ago. In one `updateMany`, it sets `daily_free_improvements = 2` and `free_improvement_lastTime_used = null`. It publishes nothing. Note: the field is named "daily", but the reset happens 6 hours after the last use.

### Publishing to RabbitMQ

`RabbitMQConfigModule` registers a NestJS microservices client named `RABBITMQ_SERVICE` with `Transport.RMQ`. It reads the broker URL from `CLOUDAMQP_URL` and uses the queue `notifications_queue`, declared `durable: true`.

`RabbitMQPublisherService.publishNotification(routingKey, message)` calls `client.emit(routingKey, message)`. `emit` is fire-and-forget: it does not wait for a reply. The parameter is called `routingKey`, but it is the NestJS *pattern*, not an AMQP routing key. With `@nestjs/microservices` 10.3.9 (the installed version), the client sends a JSON packet `{ pattern, data }` straight to `notifications_queue` through the default exchange.

### Delivering to the browser (SSE)

`NotificationsController` serves `GET /notifications/sse?userId=<id>`. It opens an SSE stream, sends a `keep-alive` message every 30 seconds, and registers a callback with `NotificationsService.subscribe(userId, ...)`. When the client disconnects, it removes the callback.

`NotificationsService` keeps the callbacks in a plain object in memory, keyed by `userId`. It has two handlers marked `@EventPattern('improvement.deleted')` and `@EventPattern('plan.expired')`. Both call `notifySubscribers(userId, data)`, which writes the event to that user's open SSE streams.

### The gap between the queue and SSE

As the code stands, events reach `notifications_queue` but do not reach the SSE streams of this service:

- `src/main.ts` creates only an HTTP app. It never calls `connectMicroservice()` or `startAllMicroservices()`, so this process does not consume `notifications_queue`.
- NestJS binds `@EventPattern` handlers only on controllers. The handlers here are on `NotificationsService`, which is a provider, so they would not be registered even with a consumer running. (Checked in the installed `@nestjs/microservices` 10.3.9: `MicroservicesModule.setupListeners` scans only `controllers`.)

Some other service may consume `notifications_queue`; nothing in this repository shows one (unknown).

### Message flow

```mermaid
flowchart LR
    subgraph svc["Message-Queue (one NestJS process)"]
        IT["ImprovementsTasksService<br/>every 6 hours"]
        PT["PlanTasksService<br/>every hour"]
        UT["UserTasksService<br/>every hour"]
        PUB["RabbitMQPublisherService<br/>client.emit()"]
        NC["NotificationsController<br/>GET /notifications/sse"]
        NS["NotificationsService<br/>in-memory subscribers"]
    end
    DB[("PostgreSQL<br/>via Prisma")]
    Q[["RabbitMQ<br/>notifications_queue"]]
    B["Browser"]

    IT -- "delete Improvement" --> DB
    PT -- "update Plan" --> DB
    UT -- "updateMany User" --> DB
    IT -- "improvement.deleted" --> PUB
    PT -- "plan.expired" --> PUB
    PUB --> Q
    Q -.->|"no consumer in this repo"| NS
    NS --> NC
    NC -- "SSE stream" --> B
```

### Configuration

Read through `@nestjs/config` (`ConfigModule.forRoot()` also loads a `.env` file, which `.gitignore` excludes):

| Variable | Used by | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Prisma `url` | PostgreSQL connection |
| `DIRECT_DATABASE_URL` | Prisma `directUrl` | Direct (non-pooled) connection, used by Prisma Migrate |
| `CLOUDAMQP_URL` | `RabbitMQConfigModule` | RabbitMQ (AMQP) URL |
| `PORT` | `src/main.ts` | HTTP port; defaults to `5000` |

## Design decisions

- **A separate process for background work.** The jobs run in their own NestJS app, apart from whatever app writes the data. *Why (inferred):* to keep slow, periodic database sweeps out of the request path of the main app.
- **In-process cron with `@nestjs/schedule`.** Schedules live in code as `@Cron` decorators, not in an external scheduler. *Why (inferred):* one deployable unit, schedules versioned with the code.
- **Hard delete for improvements, soft expiry for plans.** Improvements are deleted after 24 hours. Plans are kept and marked `isActive = false`, with `renewsAt` cleared so the next run skips them. *Why (inferred):* plans hold billing records worth keeping; improvements are short-lived.
- **Events instead of direct calls.** Jobs announce what they changed with `emit` to a durable RabbitMQ queue and do not wait for a reply. *Why (inferred):* to decouple the jobs from whoever delivers notifications.
- **SSE instead of WebSockets.** Notifications only go from server to browser, so a one-way HTTP stream is enough. The 30-second keep-alive keeps idle connections open. *Why the keep-alive (inferred):* hosting routers and proxies close idle connections.
- **Configuration through `ConfigService`.** Commit `52e2ed0` moved from `process.env` to `ConfigService`.
- **Heroku-style deploy.** The `Procfile` defines one `web` process that installs, builds and starts the app (`npm run start:prod`). The host is inferred to be Heroku from the `Procfile` and commit messages; the `CLOUDAMQP_URL` name suggests the CloudAMQP add-on (inferred).
- **Pooled and direct database URLs.** Prisma has both `url` and `directUrl`. *Why (inferred):* the app goes through a connection pooler, while migrations need a direct connection.

## Running it

### Prerequisites

- Node.js and npm. (Checked with Node 22.)
- A PostgreSQL database with the tables from `prisma/schema.prisma`.
- A RabbitMQ broker.

### Setup

```bash
npm ci
```

`npm ci` also generates the Prisma client (through the `@prisma/client` install step). If it does not, run:

```bash
npx prisma generate
```

Create a `.env` file with your own values:

```
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DB
DIRECT_DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DB
CLOUDAMQP_URL=amqp://USER:PASSWORD@HOST:5672
PORT=5000
```

For a local, empty database only, you can create the tables from the schema. Do not run this against a database another app owns:

```bash
npx prisma db push
```

### Run

```bash
npm run start:dev
```

Production build and start (what the `Procfile` does):

```bash
npm run build
```

```bash
npm run start:prod
```

### Test and lint

```bash
npm test
```

This runs the one unit test, `src/app.controller.spec.ts` (the starter `Hello World!` test). It passes. The jobs and notifications have no tests.

```bash
npm run test:e2e
```

This currently fails: Jest cannot resolve the `src/...` imports (for example `src/prisma.service`), because `test/jest-e2e.json` has no `moduleNameMapper`. `nest build` rewrites those paths, so the build itself works. Even with that fixed, the e2e test would need a reachable database, because `PrismaService` connects when the app starts.

```bash
npm run lint
```

```bash
npm run format
```

## Scaling and next steps

These are proposals. None of them is implemented.

### Bottlenecks and fixes

1. **Duplicate jobs with more than one instance.** Every running process runs every `@Cron` job. Two instances would expire the same plans and send each event twice. *Proposal:* run the jobs in one worker process, separate from the HTTP/SSE process; or take a PostgreSQL advisory lock at the start of each job so only one instance runs it.
2. **Row-by-row deletes.** `deleteOldImprovements` loads every old improvement into memory, then makes one `DELETE` and one publish per row. *Proposal:* work in batches (`take` with a cursor), delete each batch with `deleteMany`, and publish per batch or per user.
3. **Full scan of canceled plans.** `lookForPlanCancelation` loads every plan that was ever canceled, then filters on `renewsAt` in JavaScript, every hour. That set only grows. *Proposal:* put `renewsAt <= now` in the query and add an index on `(canceledAt, renewsAt)`.
4. **Two queries where one would do.** `resetFreeImprovement` reads the users, then updates them by id. *Proposal:* one `updateMany` with the same `where`, and an index on `free_improvement_lastTime_used`.
5. **No indexes for the job filters.** The schema has unique constraints but no `@@index` on `Improvement.createdAt`, `Plan.canceledAt`/`renewsAt` or `User.free_improvement_lastTime_used`. *Proposal:* add them in the app that owns the migrations.
6. **Several Prisma clients.** `PrismaService` is listed in the `providers` of four modules (`AppModule`, `ImprovementsTasksModule`, `PlanTasksModule`, `UserTasksModule`), so Nest creates four `PrismaClient` instances, each with its own connection pool. *Proposal:* one global `PrismaModule` that exports a single `PrismaService`.
7. **Notifications are not wired.** See [The gap between the queue and SSE](#the-gap-between-the-queue-and-sse). *Proposal:* move the `@EventPattern` handlers to a controller, and in `main.ts` call `connectMicroservice({ transport: Transport.RMQ, options: { queue: 'notifications_queue', ... } })` and `startAllMicroservices()`. Also list `NotificationsService` in one module only: today `AppModule` and `NotificationsModule` each create their own instance.
8. **SSE state is in memory.** Subscribers live in one process. With several instances sharing one queue, RabbitMQ hands each message to one consumer, which may not hold that user's SSE connection. *Proposal:* publish to a fanout exchange with one exclusive queue per instance, or use a shared pub/sub (for example Redis) keyed by `userId`.
9. **Messages can be lost.** The queue is durable, but the client does not set `persistent: true`, and `emit` errors are not handled. The database change and the publish are not atomic: if the process stops between them, the event is lost. *Proposal:* set `persistent: true`, use manual acks with a dead-letter queue on the consumer side, and write events to an outbox table in the same transaction as the change.

### Known limits

- **No authentication on SSE.** `GET /notifications/sse` trusts the `userId` in the query string. Anyone who knows a user id can listen to that user's events. CORS is set to `origin: true` with `credentials: true`, which accepts any origin.
- **A request without `userId` hangs.** The controller returns without sending a response.
- **Plans with no `renewsAt` never expire.** `lookForPlanCancelation` only acts when `renewsAt` is set.
- **Slow starts.** The `Procfile` installs the Nest CLI globally, runs `npm install` and builds on every start of the `web` process. A build step at deploy time would remove that.
- **Logging.** All logging is `console.log`, and it includes user ids and event contents. There are no metrics.
- **Tests.** Only the starter test exists. The jobs have no tests, and the e2e test does not run (see [Test and lint](#test-and-lint)).
- **Leftover starter code.** `AppController` and `AppService` still serve `Hello World!` at `GET /`.
