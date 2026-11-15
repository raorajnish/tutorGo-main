-- CreateEnum
CREATE TYPE "FaceEnrollmentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "face_enrollments" (
    "id" TEXT NOT NULL,
    "instituteId" TEXT NOT NULL,
    "subject" "FaceSubject" NOT NULL,
    "studentId" TEXT,
    "userId" TEXT,
    "status" "FaceEnrollmentStatus" NOT NULL DEFAULT 'PENDING',
    "snapshot" TEXT,
    "submittedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,

    CONSTRAINT "face_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "face_challenges" (
    "id" TEXT NOT NULL,
    "instituteId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "holderId" TEXT NOT NULL,
    "scope" TEXT,
    "action" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "face_challenges_pkey" PRIMARY KEY ("id")
);

-- AlterTable: existing templates predate review, so they are approved.
ALTER TABLE "face_templates" ADD COLUMN "status" "FaceEnrollmentStatus" NOT NULL DEFAULT 'APPROVED',
ADD COLUMN "enrollmentId" TEXT;

-- CreateIndex
CREATE INDEX "face_enrollments_instituteId_status_idx" ON "face_enrollments"("instituteId", "status");
CREATE INDEX "face_enrollments_studentId_idx" ON "face_enrollments"("studentId");
CREATE INDEX "face_enrollments_userId_idx" ON "face_enrollments"("userId");
CREATE INDEX "face_challenges_expiresAt_idx" ON "face_challenges"("expiresAt");
CREATE INDEX "face_templates_enrollmentId_idx" ON "face_templates"("enrollmentId");

-- AddForeignKey
ALTER TABLE "face_enrollments" ADD CONSTRAINT "face_enrollments_instituteId_fkey" FOREIGN KEY ("instituteId") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "face_enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
