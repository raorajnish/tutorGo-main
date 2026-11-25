-- AlterTable
ALTER TABLE "institutes" ADD COLUMN IF NOT EXISTS "facultyUpdateWindowHours" INTEGER NOT NULL DEFAULT 48;
