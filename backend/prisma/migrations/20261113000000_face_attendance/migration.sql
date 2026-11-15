-- CreateEnum
CREATE TYPE "AttendanceMethod" AS ENUM ('MANUAL', 'FACULTY_FACE', 'KIOSK_FACE', 'AUTO_ABSENT');

-- CreateEnum
CREATE TYPE "FaceSubject" AS ENUM ('STUDENT', 'FACULTY');

-- CreateEnum
CREATE TYPE "FaceCheckResult" AS ENUM ('PASSED', 'FAILED', 'OVERRIDE');

-- AlterEnum
ALTER TYPE "ModuleCode" ADD VALUE 'FACE_ATTENDANCE';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "photoPublicId" TEXT,
ADD COLUMN     "photoUrl" TEXT;

-- AlterTable
ALTER TABLE "students" ADD COLUMN     "photoPublicId" TEXT,
ADD COLUMN     "photoUrl" TEXT;

-- AlterTable
ALTER TABLE "lectures" ADD COLUMN     "autoClosedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "attendance_records" ADD COLUMN     "faceDeviceId" TEXT,
ADD COLUMN     "faceScore" DOUBLE PRECISION,
ADD COLUMN     "method" "AttendanceMethod" NOT NULL DEFAULT 'MANUAL';

-- CreateTable
CREATE TABLE "face_attendance_configs" (
    "instituteId" TEXT NOT NULL,
    "facultyVerifyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "studentFaceEnabled" BOOLEAN NOT NULL DEFAULT false,
    "kioskEnabled" BOOLEAN NOT NULL DEFAULT false,
    "threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.363,
    "detectScore" DOUBLE PRECISION NOT NULL DEFAULT 0.9,
    "requireLiveness" BOOLEAN NOT NULL DEFAULT true,
    "blockUnenrolled" BOOLEAN NOT NULL DEFAULT false,
    "lateAfterMinutes" INTEGER NOT NULL DEFAULT 10,
    "autoAbsentEnabled" BOOLEAN NOT NULL DEFAULT true,
    "autoAbsentGraceMinutes" INTEGER NOT NULL DEFAULT 10,
    "checkRetentionDays" INTEGER NOT NULL DEFAULT 180,
    "facultySelfEnroll" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "face_attendance_configs_pkey" PRIMARY KEY ("instituteId")
);

-- CreateTable
CREATE TABLE "face_templates" (
    "id" TEXT NOT NULL,
    "instituteId" TEXT NOT NULL,
    "subject" "FaceSubject" NOT NULL,
    "studentId" TEXT,
    "userId" TEXT,
    "embedding" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL DEFAULT 'sface-2021dec',
    "quality" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "enrolledById" TEXT,
    "consentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kiosk_devices" (
    "id" TEXT NOT NULL,
    "instituteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'STUDENT',
    "secretHash" TEXT,
    "pinHash" TEXT,
    "pairingHash" TEXT,
    "pairingExpiresAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kiosk_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_checks" (
    "id" TEXT NOT NULL,
    "instituteId" TEXT NOT NULL,
    "subject" "FaceSubject" NOT NULL,
    "userId" TEXT,
    "studentId" TEXT,
    "lectureId" TEXT,
    "deviceId" TEXT,
    "result" "FaceCheckResult" NOT NULL,
    "score" DOUBLE PRECISION,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_consents" (
    "id" TEXT NOT NULL,
    "instituteId" TEXT NOT NULL,
    "subject" "FaceSubject" NOT NULL,
    "studentId" TEXT,
    "userId" TEXT,
    "givenBy" TEXT NOT NULL,
    "guardianName" TEXT,
    "guardianRelation" TEXT,
    "noticeVersion" TEXT NOT NULL,
    "recordedById" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "face_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "face_templates_instituteId_subject_idx" ON "face_templates"("instituteId", "subject");

-- CreateIndex
CREATE INDEX "face_templates_studentId_idx" ON "face_templates"("studentId");

-- CreateIndex
CREATE INDEX "face_templates_userId_idx" ON "face_templates"("userId");

-- CreateIndex
CREATE INDEX "kiosk_devices_instituteId_idx" ON "kiosk_devices"("instituteId");

-- CreateIndex
CREATE INDEX "face_checks_instituteId_createdAt_idx" ON "face_checks"("instituteId", "createdAt");

-- CreateIndex
CREATE INDEX "face_checks_lectureId_idx" ON "face_checks"("lectureId");

-- CreateIndex
CREATE INDEX "face_consents_instituteId_idx" ON "face_consents"("instituteId");

-- CreateIndex
CREATE INDEX "face_consents_studentId_idx" ON "face_consents"("studentId");

-- CreateIndex
CREATE INDEX "face_consents_userId_idx" ON "face_consents"("userId");

-- AddForeignKey
ALTER TABLE "face_attendance_configs" ADD CONSTRAINT "face_attendance_configs_instituteId_fkey" FOREIGN KEY ("instituteId") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_instituteId_fkey" FOREIGN KEY ("instituteId") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kiosk_devices" ADD CONSTRAINT "kiosk_devices_instituteId_fkey" FOREIGN KEY ("instituteId") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_checks" ADD CONSTRAINT "face_checks_instituteId_fkey" FOREIGN KEY ("instituteId") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_checks" ADD CONSTRAINT "face_checks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_checks" ADD CONSTRAINT "face_checks_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "kiosk_devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_consents" ADD CONSTRAINT "face_consents_instituteId_fkey" FOREIGN KEY ("instituteId") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_consents" ADD CONSTRAINT "face_consents_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "face_consents" ADD CONSTRAINT "face_consents_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

