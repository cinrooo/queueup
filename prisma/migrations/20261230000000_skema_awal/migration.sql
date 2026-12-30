-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('PATIENT', 'DOCTOR', 'RECEPTIONIST', 'ADMIN');

-- CreateEnum
CREATE TYPE "session_slot" AS ENUM ('MORNING', 'AFTERNOON', 'EVENING');

-- CreateEnum
CREATE TYPE "session_status" AS ENUM ('OPEN', 'REGISTRATION_CLOSED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "appointment_source" AS ENUM ('ONLINE', 'WALK_IN');

-- CreateEnum
CREATE TYPE "cancelled_by" AS ENUM ('PATIENT', 'RECEPTIONIST', 'CLINIC');

-- CreateEnum
CREATE TYPE "queue_status" AS ENUM ('WAITING', 'CALLED', 'IN_CONSULTATION', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "notification_kind" AS ENUM ('RESERVED', 'NEAR_TURN', 'CALLED', 'SKIPPED', 'CANCELLED', 'NO_SHOW');

-- CreateTable
CREATE TABLE "clinics" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    "tv_code" TEXT NOT NULL DEFAULT replace(((gen_random_uuid())::text || (gen_random_uuid())::text), '-'::text, ''::text),
    "demo_expires_at" TIMESTAMPTZ(3),
    "demo_last_active_at" TIMESTAMPTZ(3),
    "demo_lease_holder" UUID,
    "demo_lease_until" TIMESTAMPTZ(3),
    "demo_last_tick_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "clinics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "user_role" NOT NULL DEFAULT 'PATIENT',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_profiles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "user_id" UUID,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "online_blocked_until" TIMESTAMPTZ(3),
    "strikes_counted_from" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "patient_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_staff" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "position" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "clinic_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "specializations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "specializations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctors" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "specialization_id" UUID NOT NULL,
    "queue_letter" CHAR(1) NOT NULL,
    "consult_minutes" INTEGER NOT NULL DEFAULT 15,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "doctors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rooms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_services" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "clinic_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_hours" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "day_of_week" SMALLINT NOT NULL,
    "open_minute" INTEGER NOT NULL,
    "close_minute" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "clinic_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "day_of_week" SMALLINT NOT NULL,
    "slot" "session_slot" NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "quota" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "doctor_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "practice_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "session_date" DATE NOT NULL,
    "slot" "session_slot" NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "quota" INTEGER NOT NULL,
    "extra_quota" INTEGER NOT NULL DEFAULT 0,
    "booked_count" INTEGER NOT NULL DEFAULT 0,
    "last_number" INTEGER NOT NULL DEFAULT 0,
    "status" "session_status" NOT NULL DEFAULT 'OPEN',
    "closed_by_id" UUID,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "practice_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "practice_session_id" UUID NOT NULL,
    "service_id" UUID,
    "source" "appointment_source" NOT NULL,
    "created_by_id" UUID NOT NULL,
    "cancelled_by" "cancelled_by",
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "queue_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "practice_session_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "queue_status" NOT NULL DEFAULT 'WAITING',
    "is_present" BOOLEAN NOT NULL DEFAULT false,
    "checked_in_at" TIMESTAMPTZ(3),
    "call_count" INTEGER NOT NULL DEFAULT 0,
    "skip_count" INTEGER NOT NULL DEFAULT 0,
    "called_at" TIMESTAMPTZ(3),
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "strike_voided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "queue_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "queue_record_id" UUID NOT NULL,
    "kind" "notification_kind" NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "clinic_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "actor_role" "user_role",
    "action" TEXT NOT NULL,
    "object_type" TEXT NOT NULL,
    "object_id" UUID NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT,
    "reason" TEXT,
    "details" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clinics_tv_code_key" ON "clinics"("tv_code");

-- CreateIndex
CREATE INDEX "clinics_demo_expires_at_idx" ON "clinics"("demo_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_clinic_id_role_idx" ON "users"("clinic_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "users_id_clinic_id_key" ON "users"("id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_profiles_user_id_key" ON "patient_profiles"("user_id");

-- CreateIndex
CREATE INDEX "patient_profiles_clinic_id_phone_idx" ON "patient_profiles"("clinic_id", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "patient_profiles_id_clinic_id_key" ON "patient_profiles"("id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_profiles_user_id_clinic_id_key" ON "patient_profiles"("user_id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_staff_user_id_key" ON "clinic_staff"("user_id");

-- CreateIndex
CREATE INDEX "clinic_staff_clinic_id_idx" ON "clinic_staff"("clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_staff_user_id_clinic_id_key" ON "clinic_staff"("user_id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "specializations_id_clinic_id_key" ON "specializations"("id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "specializations_clinic_id_name_key" ON "specializations"("clinic_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_user_id_key" ON "doctors"("user_id");

-- CreateIndex
CREATE INDEX "doctors_specialization_id_idx" ON "doctors"("specialization_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_id_clinic_id_key" ON "doctors"("id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_user_id_clinic_id_key" ON "doctors"("user_id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_clinic_id_queue_letter_key" ON "doctors"("clinic_id", "queue_letter");

-- CreateIndex
CREATE UNIQUE INDEX "rooms_id_clinic_id_key" ON "rooms"("id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "rooms_clinic_id_name_key" ON "rooms"("clinic_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_services_id_clinic_id_key" ON "clinic_services"("id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_services_clinic_id_name_key" ON "clinic_services"("clinic_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_hours_clinic_id_day_of_week_key" ON "clinic_hours"("clinic_id", "day_of_week");

-- CreateIndex
CREATE INDEX "doctor_schedules_clinic_id_idx" ON "doctor_schedules"("clinic_id");

-- CreateIndex
CREATE INDEX "doctor_schedules_room_id_idx" ON "doctor_schedules"("room_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_schedules_doctor_id_day_of_week_slot_key" ON "doctor_schedules"("doctor_id", "day_of_week", "slot");

-- CreateIndex
CREATE INDEX "practice_sessions_clinic_id_session_date_idx" ON "practice_sessions"("clinic_id", "session_date");

-- CreateIndex
CREATE UNIQUE INDEX "practice_sessions_id_clinic_id_key" ON "practice_sessions"("id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "practice_sessions_doctor_id_session_date_slot_key" ON "practice_sessions"("doctor_id", "session_date", "slot");

-- CreateIndex
CREATE INDEX "appointments_patient_id_created_at_idx" ON "appointments"("patient_id", "created_at");

-- CreateIndex
CREATE INDEX "appointments_practice_session_id_idx" ON "appointments"("practice_session_id");

-- CreateIndex
CREATE INDEX "appointments_clinic_id_idx" ON "appointments"("clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_identity_key" ON "appointments"("id", "practice_session_id", "patient_id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "queue_records_appointment_id_key" ON "queue_records"("appointment_id");

-- CreateIndex
CREATE INDEX "queue_records_patient_id_status_idx" ON "queue_records"("patient_id", "status");

-- CreateIndex
CREATE INDEX "queue_records_clinic_id_idx" ON "queue_records"("clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "queue_records_id_clinic_id_key" ON "queue_records"("id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "queue_records_identity_key" ON "queue_records"("appointment_id", "practice_session_id", "patient_id", "clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "queue_records_practice_session_id_number_key" ON "queue_records"("practice_session_id", "number");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_queue_record_id_idx" ON "notifications"("queue_record_id");

-- CreateIndex
CREATE INDEX "notifications_clinic_id_idx" ON "notifications"("clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_user_id_queue_record_id_kind_sequence_key" ON "notifications"("user_id", "queue_record_id", "kind", "sequence");

-- CreateIndex
CREATE INDEX "activity_logs_clinic_id_created_at_idx" ON "activity_logs"("clinic_id", "created_at");

-- CreateIndex
CREATE INDEX "activity_logs_object_type_object_id_idx" ON "activity_logs"("object_type", "object_id");

-- CreateIndex
CREATE INDEX "activity_logs_actor_user_id_idx" ON "activity_logs"("actor_user_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_user_id_clinic_id_fkey" FOREIGN KEY ("user_id", "clinic_id") REFERENCES "users"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "clinic_staff" ADD CONSTRAINT "clinic_staff_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "clinic_staff" ADD CONSTRAINT "clinic_staff_user_id_clinic_id_fkey" FOREIGN KEY ("user_id", "clinic_id") REFERENCES "users"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "specializations" ADD CONSTRAINT "specializations_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_user_id_clinic_id_fkey" FOREIGN KEY ("user_id", "clinic_id") REFERENCES "users"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_specialization_id_clinic_id_fkey" FOREIGN KEY ("specialization_id", "clinic_id") REFERENCES "specializations"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "clinic_services" ADD CONSTRAINT "clinic_services_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "clinic_hours" ADD CONSTRAINT "clinic_hours_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "doctor_schedules" ADD CONSTRAINT "doctor_schedules_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "doctor_schedules" ADD CONSTRAINT "doctor_schedules_doctor_id_clinic_id_fkey" FOREIGN KEY ("doctor_id", "clinic_id") REFERENCES "doctors"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "doctor_schedules" ADD CONSTRAINT "doctor_schedules_room_id_clinic_id_fkey" FOREIGN KEY ("room_id", "clinic_id") REFERENCES "rooms"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_doctor_id_clinic_id_fkey" FOREIGN KEY ("doctor_id", "clinic_id") REFERENCES "doctors"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_room_id_clinic_id_fkey" FOREIGN KEY ("room_id", "clinic_id") REFERENCES "rooms"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_closed_by_id_clinic_id_fkey" FOREIGN KEY ("closed_by_id", "clinic_id") REFERENCES "users"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_id_clinic_id_fkey" FOREIGN KEY ("patient_id", "clinic_id") REFERENCES "patient_profiles"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_practice_session_id_clinic_id_fkey" FOREIGN KEY ("practice_session_id", "clinic_id") REFERENCES "practice_sessions"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_service_id_clinic_id_fkey" FOREIGN KEY ("service_id", "clinic_id") REFERENCES "clinic_services"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_created_by_id_clinic_id_fkey" FOREIGN KEY ("created_by_id", "clinic_id") REFERENCES "users"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "queue_records" ADD CONSTRAINT "queue_records_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "queue_records" ADD CONSTRAINT "queue_records_appointment_identity_fkey" FOREIGN KEY ("appointment_id", "practice_session_id", "patient_id", "clinic_id") REFERENCES "appointments"("id", "practice_session_id", "patient_id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "queue_records" ADD CONSTRAINT "queue_records_practice_session_id_clinic_id_fkey" FOREIGN KEY ("practice_session_id", "clinic_id") REFERENCES "practice_sessions"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "queue_records" ADD CONSTRAINT "queue_records_patient_id_clinic_id_fkey" FOREIGN KEY ("patient_id", "clinic_id") REFERENCES "patient_profiles"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_clinic_id_fkey" FOREIGN KEY ("user_id", "clinic_id") REFERENCES "users"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_queue_record_id_clinic_id_fkey" FOREIGN KEY ("queue_record_id", "clinic_id") REFERENCES "queue_records"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_actor_user_id_clinic_id_fkey" FOREIGN KEY ("actor_user_id", "clinic_id") REFERENCES "users"("id", "clinic_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
