import amqplib from "amqplib";
import { DomainEvent, routeDomainEvent } from "./hub.js";

export const EXCHANGE_NAME = "gharsa.events";
const QUEUE_NAME = "realtime.events";
const RETRY_DELAY_MS = 5000;

type RabbitConnection = Awaited<ReturnType<typeof amqplib.connect>>;

let connection: RabbitConnection | null = null;
let retryTimer: NodeJS.Timeout | null = null;
let isConnecting = false;

const scheduleReconnect = () => {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connectRabbitConsumer();
  }, RETRY_DELAY_MS);
  retryTimer.unref();
};

export const connectRabbitConsumer = async (): Promise<void> => {
  if (connection || isConnecting) return;

  const url = process.env.RABBITMQ_URL;
  if (!url) {
    console.error("[realtime-service] RABBITMQ_URL is not set in .env");
    return;
  }

  isConnecting = true;
  try {
    const conn = await amqplib.connect(url);
    connection = conn;

    conn.on("error", (err) => {
      console.error("[realtime-service] RabbitMQ connection error:", err);
    });
    conn.on("close", () => {
      console.warn("[realtime-service] RabbitMQ connection closed; retrying in 5s");
      connection = null;
      scheduleReconnect();
    });

    const ch = await conn.createChannel();
    ch.on("error", (err) => {
      console.error("[realtime-service] RabbitMQ channel error:", err);
    });

    await ch.assertExchange(EXCHANGE_NAME, "topic", { durable: true });
    const { queue } = await ch.assertQueue(QUEUE_NAME, {
      durable: false,
      exclusive: true,
      autoDelete: true,
    });
    await ch.bindQueue(queue, EXCHANGE_NAME, "#");

    await ch.consume(
      queue,
      (msg) => {
        if (!msg) return;
        try {
          const parsed = JSON.parse(msg.content.toString("utf8")) as DomainEvent;
          if (parsed && typeof parsed.type === "string" && parsed.data) {
            routeDomainEvent(parsed);
          }
          ch.ack(msg);
        } catch (err) {
          console.error("[realtime-service] Dropped malformed event:", err);
          ch.nack(msg, false, false);
        }
      },
      { noAck: false }
    );

    console.log(
      `[realtime-service] Consuming ${EXCHANGE_NAME} (#) via queue "${queue}"`
    );
  } catch (err) {
    console.error("[realtime-service] RabbitMQ connect failed; retrying in 5s:", err);
    connection = null;
    scheduleReconnect();
  } finally {
    isConnecting = false;
  }
};