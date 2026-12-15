import { db } from "./db";

// Failed sends that still need a human. Computed from the data every time, never a stored flag.
// A failed message stops needing attention when any of these is true:
//   - the student has left the stage the message belonged to
//   - its fallback (WhatsApp -> SMS) was sent
//   - a later message reached the same recipient on the same channel
//     (for example after an admin corrected the number and resent)
export async function unresolvedFailedSends() {
  const failed = await db.message.findMany({
    where: { status: "FAILED" },
    orderBy: { createdAt: "desc" },
    include: { student: { select: { id: true, name: true, stage: true } } },
  });
  const sent = await db.message.findMany({
    where: { status: "SENT", studentId: { in: failed.map((m) => m.studentId) } },
    select: { studentId: true, recipient: true, channel: true, createdAt: true, fallbackOfId: true },
  });

  return failed.filter((m) => {
    if (m.student.stage !== m.stage) return false;
    const rescued = sent.some(
      (s) =>
        s.fallbackOfId === m.id ||
        (s.studentId === m.studentId &&
          s.recipient === m.recipient &&
          s.channel === m.channel &&
          s.createdAt > m.createdAt),
    );
    return !rescued;
  });
}
