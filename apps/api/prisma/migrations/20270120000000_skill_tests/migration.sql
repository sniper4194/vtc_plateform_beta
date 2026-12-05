-- CreateTable
CREATE TABLE "SkillTest" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "items" JSONB,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "startedAt" TIMESTAMP(3),
    "deadlineAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "scores" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SkillTest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SkillTest_applicationId_key" ON "SkillTest"("applicationId");

-- CreateIndex
CREATE UNIQUE INDEX "SkillTest_tokenHash_key" ON "SkillTest"("tokenHash");

-- AddForeignKey
ALTER TABLE "SkillTest" ADD CONSTRAINT "SkillTest_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

