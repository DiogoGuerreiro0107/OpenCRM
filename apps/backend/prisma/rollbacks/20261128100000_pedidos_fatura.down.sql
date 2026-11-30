-- Reverte 20261128100000_pedidos_fatura (Fase 7a). Apaga só a fila de pedidos de fatura.
DROP TABLE IF EXISTS "BillingRequest";
DROP TYPE IF EXISTS "BillingRequestStatus";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261128100000_pedidos_fatura';
