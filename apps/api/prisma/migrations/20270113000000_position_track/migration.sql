-- Partage de position par phase (évaluation des courses) : compteurs, sans coordonnées.
ALTER TABLE "Ride" ADD COLUMN "positionTrack" JSONB;
