-- Refus motivé d'un document et origine de l'envoi (chauffeur ou société).
ALTER TABLE "Document" ADD COLUMN "uploadedBy" TEXT;
ALTER TABLE "Document" ADD COLUMN "rejectReason" TEXT;
