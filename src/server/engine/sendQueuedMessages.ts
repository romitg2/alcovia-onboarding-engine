import type { Message } from "@prisma/client";
import { adapters } from "../channels";
import type { SendResult } from "../channels/types";
import { getSettings, nowFrom } from "../clock";
import { db } from "../db";
import { isInsideWindow, nextAllowedTime } from "./quietHours";

const MINUTE = 60 * 1000;
const STUCK_AFTER = 2 * MINUTE;
const BACKOFF_MINUTES = [1, 5, 15]; // wait after the 1st, 2nd and 3rd failed attempt
const BATCH = 20;

// The only code that calls a channel adapter. Returns how many sends were attempted.
export async function sendQueuedMessages(): Promise<number> {
  await recoverStuck();
  let attempted = 0;
  for (;;) {
    const batch = await claimBatch();
    if (batch.claimed === 0) break;
    for (const message of batch.toSend) {
      await deliver(message);
      attempted++;
    }
  }
  return attempted;
}

// Step 1: a worker died between "SENDING" and the result. Put the message back in the queue.
// It is retried with the same key, so a provider with idempotency keys will not send it twice.
async function recoverStuck() {
  const at = nowFrom(await getSettings());
  await db.message.updateMany({
    where: { status: "SENDING", lockedAt: { lt: new Date(at.getTime() - STUCK_AFTER) } },
    data: { status: "QUEUED", lockedAt: null },
  });
}

// Step 2: claim due messages in one transaction. After it commits, each claimed
// message is SENDING, so no other worker will pick it up.
async function claimBatch(): Promise<{ claimed: number; toSend: Message[] }> {
  return db.$transaction(async (tx) => {
    const settings = await getSettings(tx);
    const at = nowFrom(settings);

    // A paused student's messages wait. Manual resends skip the pause check.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM "Message" m
      JOIN "Student" s ON s.id = m."studentId"
      WHERE m.status = 'QUEUED'
        AND m."nextAttemptAt" <= ${at.toISOString()}::timestamp
        AND (s.paused = false OR m.manual = true)
      ORDER BY m."nextAttemptAt"
      LIMIT ${BATCH}
      FOR UPDATE OF m SKIP LOCKED`;

    const toSend: Message[] = [];
    for (const { id } of rows) {
      const message = await tx.message.findUniqueOrThrow({ where: { id }, include: { student: true } });

      // The student moved on before this went out: it is no longer true, so drop it.
      if (!message.manual && message.student.stage !== message.stage) {
        await tx.message.update({ where: { id }, data: { status: "CANCELLED" } });
        continue;
      }
      // Quiet hours, checked again at send time. Hold it until the window opens.
      if (!isInsideWindow(at, settings)) {
        await tx.message.update({ where: { id }, data: { nextAttemptAt: nextAllowedTime(at, settings) } });
        continue;
      }
      toSend.push(
        await tx.message.update({
          where: { id },
          data: { status: "SENDING", lockedAt: at, attempts: { increment: 1 } },
        }),
      );
    }
    return { claimed: rows.length, toSend };
  });
}

// Step 3: call the provider outside any transaction, so a slow provider holds no locks.
async function deliver(message: Message) {
  let result: SendResult;
  try {
    result = await adapters[message.channel].send({
      key: message.dedupeKey,
      to: message.toAddress,
      body: message.body,
    });
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  await record(message, result);
}

// Steps 4 and 5: write down what happened, and fall back if the message is dead.
async function record(message: Message, result: SendResult) {
  await db.$transaction(async (tx) => {
    const settings = await getSettings(tx);
    const at = nowFrom(settings);

    if (result.ok) {
      await tx.message.update({
        where: { id: message.id },
        data: { status: "SENT", sentAt: at, providerId: result.providerId, lockedAt: null },
      });
      return;
    }

    // A temporary failure with attempts left: back in the queue after a wait.
    if (!result.permanent && message.attempts < settings.sendMaxAttempts) {
      const wait = BACKOFF_MINUTES[Math.min(message.attempts, BACKOFF_MINUTES.length) - 1];
      await tx.message.update({
        where: { id: message.id },
        data: {
          status: "QUEUED",
          lockedAt: null,
          lastError: result.error,
          nextAttemptAt: new Date(at.getTime() + wait * MINUTE),
        },
      });
      return;
    }

    // Permanent failure, or no attempts left. FAILED rows show up in Needs attention.
    await tx.message.update({
      where: { id: message.id },
      data: { status: "FAILED", lockedAt: null, lastError: result.error },
    });

    const toParent = message.recipient === "PARENT";
    const isPhone = message.channel !== "EMAIL";
    if (result.permanent) {
      // An invalid number or a bounced address. Another channel to the same contact cannot help.
      if (toParent && isPhone) {
        await tx.student.update({ where: { id: message.studentId }, data: { phoneInvalid: true } });
      }
      if (toParent && !isPhone) {
        await tx.student.update({ where: { id: message.studentId }, data: { emailInvalid: true } });
      }
      return;
    }

    // WhatsApp is down for this number but the number may be fine: try SMS once.
    if (message.channel === "WHATSAPP") {
      await tx.message.createMany({
        data: [
          {
            studentId: message.studentId,
            jobId: message.jobId,
            stage: message.stage,
            recipient: message.recipient,
            channel: "SMS",
            toAddress: message.toAddress,
            templateKey: message.templateKey,
            body: message.body,
            dedupeKey: message.dedupeKey.replace(/:WHATSAPP$/, ":SMS"),
            nextAttemptAt: at,
            fallbackOfId: message.id,
            manual: message.manual,
            createdAt: at,
          },
        ],
        skipDuplicates: true,
      });
    }
  });
}
