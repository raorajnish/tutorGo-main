-- AlterTable: User attendancePinHash
ALTER TABLE "users" ADD COLUMN "attendancePinHash" TEXT;

-- AlterTable: Lecture geofence fields
ALTER TABLE "lectures" ADD COLUMN "geoOutOfZone" BOOLEAN,
ADD COLUMN "geofenceReason" TEXT;

-- AlterTable: Room geofence fields
ALTER TABLE "rooms" ADD COLUMN "geoEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "geoLat" DOUBLE PRECISION,
ADD COLUMN "geoLng" DOUBLE PRECISION,
ADD COLUMN "geoRadiusM" INTEGER DEFAULT 200;

-- AlterTable: FaceAttendanceConfig toggles
ALTER TABLE "face_attendance_configs" ADD COLUMN "facultyPinEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "geofenceEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: InstituteGeofence
CREATE TABLE "institute_geofences" (
    "id" TEXT NOT NULL,
    "instituteId" TEXT NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "radiusM" INTEGER NOT NULL DEFAULT 200,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "institute_geofences_pkey" PRIMARY KEY ("id")
);

-- CreateTable: InstituteFeedback
CREATE TABLE "institute_feedback" (
    "id" TEXT NOT NULL,
    "instituteId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "isAnonymous" BOOLEAN NOT NULL DEFAULT false,
    "rating" INTEGER,
    "category" TEXT,
    "message" VARCHAR(1000) NOT NULL,
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "institute_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "institute_geofences_instituteId_idx" ON "institute_geofences"("instituteId");
CREATE INDEX "institute_feedback_instituteId_idx" ON "institute_feedback"("instituteId");
CREATE INDEX "institute_feedback_studentId_idx" ON "institute_feedback"("studentId");

-- AddForeignKey
ALTER TABLE "institute_geofences" ADD CONSTRAINT "institute_geofences_instituteId_fkey" FOREIGN KEY ("instituteId") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "institute_feedback" ADD CONSTRAINT "institute_feedback_instituteId_fkey" FOREIGN KEY ("instituteId") REFERENCES "institutes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "institute_feedback" ADD CONSTRAINT "institute_feedback_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
