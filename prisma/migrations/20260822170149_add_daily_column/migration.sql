-- CreateTable
CREATE TABLE "DailyColumn" (
    "id" TEXT NOT NULL,
    "cacheKey" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "content" TEXT NOT NULL,
    "promptVersion" INTEGER NOT NULL,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyColumn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyColumn_cacheKey_key" ON "DailyColumn"("cacheKey");

-- CreateIndex
CREATE INDEX "DailyColumn_date_idx" ON "DailyColumn"("date");
