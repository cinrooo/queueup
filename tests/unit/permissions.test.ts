import { describe, expect, it } from "vitest";
import type { UserRole } from "@/generated/prisma/enums";
import { authorize, scopeFor, type Actor } from "@/server/policies/authorize";
import { PERMISSIONS, type Action, type Scope } from "@/server/policies/permissions";

const ROLES: UserRole[] = ["PATIENT", "DOCTOR", "RECEPTIONIST", "ADMIN"];

// Ditulis ulang dari bagian 5 dokumen, terpisah dari kodenya, supaya perubahan izin
// yang tidak disengaja langsung terlihat. Urutan: pasien, dokter, resepsionis, admin.
const EXPECTED: Record<Action, (Scope | null)[]> = {
  "doctor.view": ["clinic", "clinic", "clinic", "clinic"],
  "appointment.create_online": ["own", null, null, null],
  "appointment.create_walk_in": [null, null, "clinic", "clinic"],
  "appointment.cancel": ["own", null, "clinic", "clinic"],
  "queue.check_in": [null, null, "clinic", "clinic"],
  "queue.call": [null, "own_doctor", "clinic", "clinic"],
  "queue.consult": [null, "own_doctor", "clinic", "clinic"],
  "queue.mark_no_show": [null, null, "clinic", "clinic"],
  "session.close": [null, null, "clinic", "clinic"],
  "session.add_quota": [null, null, "clinic", "clinic"],
  "session.cancel": [null, null, null, "clinic"],
  "strike.void": [null, null, null, "clinic"],
  "patient.view": ["own", "own_doctor", "clinic_limited", "clinic"],
  "schedule.manage": [null, null, null, "clinic"],
  "schedule.request_leave": [null, "own_doctor", null, null],
  "clinic.manage": [null, null, null, "clinic"],
  "report.view": [null, "own_doctor", null, "clinic"],
  "activity_log.view": [null, null, null, "clinic"],
};

const actor = (role: UserRole): Actor => ({ userId: "saya", clinicId: "klinik-a", role, name: "Fiktif" });

const attempt = (role: UserRole, action: Action, resource: Parameters<typeof authorize>[2]) => {
  try {
    return authorize(actor(role), action, resource);
  } catch (error) {
    expect(error).toMatchObject({ name: "AccessError", code: "FORBIDDEN" });
    return null;
  }
};

const cases = (Object.keys(EXPECTED) as Action[]).flatMap((action) =>
  ROLES.map((role, index) => [action, role, EXPECTED[action][index] ?? null] as const));

describe("tabel izin", () => {
  it("mencakup semua tindakan yang ada", () => {
    expect(Object.keys(PERMISSIONS).toSorted()).toEqual(Object.keys(EXPECTED).toSorted());
  });

  it.each(cases)("%s oleh %s: %s", (action, role, scope) => {
    const mine = { clinicId: "klinik-a", ownerUserId: "saya", doctorUserId: "saya" };
    expect(attempt(role, action, mine)).toBe(scope);

    // Klinik lain selalu ditolak, juga untuk admin dan juga bila datanya mengaku miliknya.
    expect(attempt(role, action, { ...mine, clinicId: "klinik-b" })).toBeNull();

    // Data orang lain, atau pemilik yang lupa disertakan.
    const onlyWithinClinic = scope === "clinic" || scope === "clinic_limited" ? scope : null;
    expect(attempt(role, action, { clinicId: "klinik-a", ownerUserId: "lain", doctorUserId: "lain" })).toBe(onlyWithinClinic);
    expect(attempt(role, action, { clinicId: "klinik-a" })).toBe(onlyWithinClinic);
    expect(attempt(role, action, { clinicId: "klinik-a", ownerUserId: null, doctorUserId: null })).toBe(onlyWithinClinic);
  });

  it("tidak menukar pemilik pasien dengan pemilik dokter", () => {
    expect(attempt("PATIENT", "appointment.cancel", { clinicId: "klinik-a", doctorUserId: "saya" })).toBeNull();
    expect(attempt("DOCTOR", "queue.call", { clinicId: "klinik-a", ownerUserId: "saya" })).toBeNull();
  });

  it("menolak tindakan dan peran yang tidak dikenal", () => {
    for (const name of ["queue.delete", "constructor", "toString", "__proto__"]) {
      expect(scopeFor("ADMIN", name as Action)).toBeNull();
      expect(scopeFor(name as UserRole, "doctor.view")).toBeNull();
    }
  });
});
