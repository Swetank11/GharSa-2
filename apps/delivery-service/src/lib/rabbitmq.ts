import { randomUUID } from "node:crypto";
import amqplib from "amqplib";

export const EXCHANGE_NAME = "gharsa.events";

type RabbitConnection = Awaited<ReturnType<typeof amqplib.connect>>;
type RabbitChannel = Awaited<ReturnType<RabbitConnection["createChannel"]>>;

let connection: RabbitConnection | null = null;
let channel: RabbitChannel | null = null;
let connectPromise: Promise<RabbitChannel | null> | null = null;
let defaultSource = "gharsa-service";

export interface DomainEvent<T = Record<string, unknown>> {
  eventId: string;
  type: string;
  source: string;
  occurredAt: string;
  data: T;
}

export const connectRabbitMQ = async (
  source: string
): Promise<RabbitChannel | null> => {
  defaultSource = source;
  if (channel) return channel;
  if (connectPromise) return connectPromise;

  const url = process.env.RABBITMQ_URL;
  if (!url) {
    console.warn(`[${source}] RABBITMQ_URL is not set; events disabled`);
    return null;
  }

  connectPromise = (async () => {
    try {
      const conn = connection ?? (await amqplib.connect(url));
      if (!connection) {
        conn.on("error", (err) => {
          console.error(`[${source}] RabbitMQ connection error:`, err);
        });
        conn.on("close", () => {
          console.warn(`[${source}] RabbitMQ connection closed`);
          connection = null;
          channel = null;
        });
        connection = conn;
      }

      const ch = await conn.createChannel();
      await ch.assertExchange(EXCHANGE_NAME, "topic", { durable: true });

      ch.on("error", (err) => {
        console.error(`[${source}] RabbitMQ channel error:`, err);
      });
      ch.on("close", () => {
        channel = null;
      });

      channel = ch;
      console.log(`[${source}] Connected to RabbitMQ (${EXCHANGE_NAME})`);
      return ch;
    } catch (err) {
      console.error(`[${source}] Failed to connect to RabbitMQ:`, err);
      return null;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
};

export const publishEvent = async <T extends Record<string, unknown>>(
  routingKey: string,
  data: T
): Promise<boolean> => {
  try {
    const ch = channel ?? (await connectRabbitMQ(defaultSource));
    if (!ch) return false;

    const event: DomainEvent<T> = {
      eventId: randomUUID(),
      type: routingKey,
      source: defaultSource,
      occurredAt: new Date().toISOString(),
      data,
    };

    const ok = ch.publish(
      EXCHANGE_NAME,
      routingKey,
      Buffer.from(JSON.stringify(event)),
      {
        persistent: true,
        contentType: "application/json",
        timestamp: Math.floor(Date.now() / 1000),
      }
    );

    if (!ok) {
      console.warn(
        `[${defaultSource}] RabbitMQ write buffer full for ${routingKey}`
      );
    }

    return ok;
  } catch (err) {
    console.error(`[${defaultSource}] Failed to publish ${routingKey}:`, err);
    return false;
  }
};