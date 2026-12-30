import "dotenv/config";
import { isLocalHost, parseDatabaseEnv } from "@/lib/env";
import { DOCTOR_PHOTOS } from "@/lib/photos";
import { getDb } from "@/server/db";
import { createAccount } from "@/server/services/accounts";
import { addPastSessions } from "@/server/services/demo-history";

// Data fiktif untuk laptop sendiri. Menolak berjalan di database mana pun selain lokal.

async function main() {
  if (!isLocalHost(parseDatabaseEnv(process.env).DATABASE_URL)) {
    throw new Error("Data contoh hanya boleh diisi ke database lokal.");
  }
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("SEED_PASSWORD belum diisi di .env.");

  const db = getDb();
  try {
    if (await db.clinic.findFirst({ where: { demoExpiresAt: null } })) {
      console.log("Klinik utama sudah ada, tidak ada yang diubah.");
      return;
    }
    await db.$transaction(
      async (tx) => {
        const { id: clinicId } = await tx.clinic.create({ data: { name: "Klinik Contoh" } });
        const account = (name: string, email: string, role: Parameters<typeof createAccount>[1]["role"]) =>
          createAccount(tx, { clinicId, name, email, role, password });

        const patient = await account("Pasien Contoh", "pasien@queueup.test", "PATIENT");
        await tx.patientProfile.create({
          data: { clinicId, userId: patient.id, name: patient.name, phone: "080000000000" },
        });

        const doctor = await account("dr. Contoh", "dokter@queueup.test", "DOCTOR");
        await tx.user.update({ where: { id: doctor.id }, data: { image: DOCTOR_PHOTOS[0].value } });
        const { id: specializationId } = await tx.specialization.create({ data: { clinicId, name: "Umum" } });
        const { id: roomId } = await tx.room.create({ data: { clinicId, name: "Ruang 1" } });
        const { id: doctorId } = await tx.doctor.create({
          data: { clinicId, userId: doctor.id, specializationId, queueLetter: "A" },
        });
        // Setiap hari pagi, siang, dan sore, supaya selalu ada sesi yang bisa dicoba.
        const slots = [
          { slot: "MORNING", startMinute: 8 * 60, endMinute: 11 * 60 },
          { slot: "AFTERNOON", startMinute: 13 * 60, endMinute: 16 * 60 },
          { slot: "EVENING", startMinute: 18 * 60, endMinute: 21 * 60 },
        ] as const;
        await tx.doctorSchedule.createMany({
          data: [1, 2, 3, 4, 5, 6, 7].flatMap((dayOfWeek) =>
            slots.map((slot) => ({ clinicId, doctorId, roomId, dayOfWeek, quota: 12, ...slot }))),
        });

        await tx.clinicHour.createMany({
          data: [1, 2, 3, 4, 5, 6, 7].map((dayOfWeek) => ({ clinicId, dayOfWeek, openMinute: 480, closeMinute: 1260 })),
        });
        await tx.clinicService.create({ data: { clinicId, name: "Konsultasi dokter umum", description: "Keluhan ringan dan kontrol rutin." } });
        // Riwayat fiktif, supaya halaman Laporan langsung berisi.
        await addPastSessions(tx, { clinicId, days: 30, patients: 40 });

        const receptionist = await account("Resepsionis Contoh", "resepsionis@queueup.test", "RECEPTIONIST");
        const admin = await account("Admin Contoh", "admin@queueup.test", "ADMIN");
        await tx.clinicStaff.createMany({
          data: [
            { clinicId, userId: receptionist.id, position: "Resepsionis" },
            { clinicId, userId: admin.id, position: "Admin" },
          ],
        });
      },
      { timeout: 20_000 },
    );
    console.log("Klinik contoh dan empat akun dibuat: pasien, dokter, resepsionis, admin @queueup.test");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
