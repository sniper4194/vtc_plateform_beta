-- Secrets de configuration saisis dans la tour (chiffrés).
CREATE TABLE "AppSecret" (
    "name" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AppSecret_pkey" PRIMARY KEY ("name")
);
