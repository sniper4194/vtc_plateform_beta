#!/bin/sh
# Prépare une mission « sur place » depuis 50 min (prise en charge passée d'une heure, donc plus de 45 min après un atterrissage)
# pour le chauffeur de test, avec les 2 photos « Client absent » exigées : le bouton no-show est actif.
set -eu
PHONE="+33611223355"
psql "${DATABASE_URL%%\?*}" -v ON_ERROR_STOP=1 <<SQL
WITH d AS (SELECT id FROM "Driver" WHERE phone = '$PHONE'),
     v AS (SELECT id FROM "Vehicle" WHERE "driverId" = (SELECT id FROM d) LIMIT 1),
     r AS (SELECT id FROM "Ride" WHERE status = 'DISPATCHING' ORDER BY "createdAt" LIMIT 1)
UPDATE "Ride" SET status = 'ARRIVED', "driverId" = (SELECT id FROM d), "vehicleId" = (SELECT id FROM v), "pickupAt" = now() - interval '60 minutes'
WHERE id = (SELECT id FROM r);
INSERT INTO "RideEvent" (id, "rideId", type, actor, "createdAt")
SELECT gen_random_uuid(), id, 'ride.arrived', 'ci', now() - interval '50 minutes' FROM "Ride" WHERE status = 'ARRIVED';
INSERT INTO "RideProof" (id, "rideId", "driverId", kind, mime, image, "imageSha256", lat, lng, "distanceToPickupM", flags)
SELECT gen_random_uuid(), id, "driverId", 'NO_SHOW', 'image/jpeg', decode('ffd8ff0' || n, 'hex'), 'ci-no-show-' || n, 49.0097, 2.5479, 0, '{}'
FROM "Ride", generate_series(1, 2) AS n WHERE status = 'ARRIVED';
SELECT id, status, "pickupAt" FROM "Ride" WHERE status = 'ARRIVED';
SQL
