import "server-only";
import type { NotificationKind } from "@/generated/prisma/client";
import { NEAR_TURN_AHEAD } from "@/lib/rules/queue";
import type { LockedRecord, LockedSession, Tx } from "./locks";

/** Pasien walk-in tanpa akun tidak menerima notifikasi. */
export async function notify(
  tx: Tx,
  session: Pick<LockedSession, "clinicId">,
  record: Pick<LockedRecord, "id" | "patientUserId">,
  kind: NotificationKind,
) {
  if (!record.patientUserId) return;
  // Urutan berikutnya untuk jenis ini, supaya panggilan ulang tetap terkirim.
  const sent = await tx.notification.count({ where: { queueRecordId: record.id, kind } });
  await tx.notification.create({
    data: {
      clinicId: session.clinicId,
      userId: record.patientUserId,
      queueRecordId: record.id,
      kind,
      sequence: sent + 1,
    },
  });
}

/** Satu kali per nomor, setelah tinggal 3 orang lagi di depannya. */
export async function notifyNearTurn(tx: Tx, session: Pick<LockedSession, "id" | "clinicId">) {
  await tx.$executeRaw`
    INSERT INTO notifications (clinic_id, user_id, queue_record_id, kind)
    SELECT q.clinic_id, p.user_id, q.id, 'NEAR_TURN'
    FROM queue_records q JOIN patient_profiles p ON p.id = q.patient_id
    WHERE q.practice_session_id = ${session.id}::uuid AND q.status = 'WAITING' AND p.user_id IS NOT NULL
      AND (SELECT count(*) FROM queue_records o
           WHERE o.practice_session_id = q.practice_session_id AND o.id <> q.id
             AND (o.status IN ('CALLED', 'IN_CONSULTATION')
                  OR (o.status = 'WAITING' AND o.is_present AND o.number < q.number))) <= ${NEAR_TURN_AHEAD}
    ON CONFLICT (user_id, queue_record_id, kind, sequence) DO NOTHING`;
}
