import { Queue, QueueEvents } from "bullmq";
import { Redis } from "ioredis";
import { config } from "../config.js";

export const connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
export const runsQueue = new Queue("runs", { connection });
export const runsQueueEvents = new QueueEvents("runs", { connection });
