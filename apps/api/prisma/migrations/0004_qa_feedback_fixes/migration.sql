-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'REPORT_SUBMITTED';

-- DropForeignKey
ALTER TABLE "Report" DROP CONSTRAINT "Report_authorId_fkey";

-- AlterTable
ALTER TABLE "Report"
  ALTER COLUMN "authorId" DROP NOT NULL,
  ADD COLUMN "authorName" TEXT,
  ADD COLUMN "authorDepartment" TEXT,
  ADD COLUMN "authorDepartmentEn" TEXT,
  ADD COLUMN "editedTabs" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "supersedesId" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill existing reports with author snapshot & updatedAt
UPDATE "Report" AS r
SET
  "authorName" = u."name",
  "authorDepartment" = d."name",
  "authorDepartmentEn" = d."nameEn",
  "updatedAt" = r."createdAt"
FROM "User" AS u
LEFT JOIN "Department" AS d ON d."id" = u."departmentId"
WHERE r."authorId" = u."id";

UPDATE "Report"
SET "updatedAt" = "createdAt"
WHERE "authorId" IS NULL;

-- CreateIndex
CREATE INDEX "Report_projectId_authorId_idx" ON "Report"("projectId", "authorId");

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "Report"("id") ON DELETE SET NULL ON UPDATE CASCADE;
