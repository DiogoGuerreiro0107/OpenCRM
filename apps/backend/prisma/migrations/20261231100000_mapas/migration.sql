-- Fase 10g1: mapas — a posição de cada empresa (docs/plano-fase-10-modulos-adicionais.md, pacote 10g1).
-- Só acrescenta: nada muda nas tabelas existentes.

-- CreateEnum
CREATE TYPE "MapLocationStatus" AS ENUM ('PENDING', 'FOUND', 'NOT_FOUND', 'FAILED');

-- CreateEnum
CREATE TYPE "MapAccuracy" AS ENUM ('EXACT', 'STREET', 'POSTCODE', 'LOCALITY', 'REGION');

-- CreateEnum
CREATE TYPE "MapLocationSource" AS ENUM ('GEOCODER', 'MANUAL');

-- CreateTable
CREATE TABLE "MapLocation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "addressKey" TEXT NOT NULL,
    "status" "MapLocationStatus" NOT NULL DEFAULT 'PENDING',
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracy" "MapAccuracy",
    "source" "MapLocationSource",
    "provider" TEXT,
    "setById" TEXT,
    "locatedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MapLocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MapLocation_companyId_key" ON "MapLocation"("companyId");

-- CreateIndex
CREATE INDEX "MapLocation_status_nextAttemptAt_idx" ON "MapLocation"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "MapLocation_latitude_longitude_idx" ON "MapLocation"("latitude", "longitude");

-- CreateIndex
CREATE INDEX "MapLocation_setById_idx" ON "MapLocation"("setById");

-- AddForeignKey
ALTER TABLE "MapLocation" ADD CONSTRAINT "MapLocation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MapLocation" ADD CONSTRAINT "MapLocation_setById_fkey" FOREIGN KEY ("setById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Uma posição encontrada tem coordenadas e uma origem; as outras não têm nenhuma das duas.
ALTER TABLE "MapLocation" ADD CONSTRAINT "MapLocation_found_check" CHECK (("status" = 'FOUND') = ("latitude" IS NOT NULL));
ALTER TABLE "MapLocation" ADD CONSTRAINT "MapLocation_pair_check" CHECK (("latitude" IS NULL) = ("longitude" IS NULL));
ALTER TABLE "MapLocation" ADD CONSTRAINT "MapLocation_source_check" CHECK (("status" = 'FOUND') = ("source" IS NOT NULL));
-- A precisão é do fornecedor: a posição posta à mão não a tem; a localizada tem sempre.
ALTER TABLE "MapLocation" ADD CONSTRAINT "MapLocation_accuracy_check" CHECK (("source" = 'GEOCODER') = ("accuracy" IS NOT NULL));
ALTER TABLE "MapLocation" ADD CONSTRAINT "MapLocation_range_check" CHECK (
  "latitude" IS NULL OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
);
ALTER TABLE "MapLocation" ADD CONSTRAINT "MapLocation_attempts_check" CHECK ("attempts" >= 0);

-- A chave da morada: morada, código postal, localidade e país, em minúsculas e sem espaços a mais. Quando a morada da
-- empresa muda, a chave guardada deixa de bater e a posição volta a «À espera» (a fila compara as duas).
CREATE FUNCTION maps_address_key(address TEXT, postal_code TEXT, city TEXT, country TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT md5(concat_ws('|',
    regexp_replace(lower(btrim(coalesce(address, ''))), '\s+', ' ', 'g'),
    regexp_replace(lower(btrim(coalesce(postal_code, ''))), '\s+', ' ', 'g'),
    regexp_replace(lower(btrim(coalesce(city, ''))), '\s+', ' ', 'g'),
    regexp_replace(lower(btrim(coalesce(country, ''))), '\s+', ' ', 'g')))
$$;
