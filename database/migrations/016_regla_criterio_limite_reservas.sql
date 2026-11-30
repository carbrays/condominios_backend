-- Migration: 016_regla_criterio_limite_reservas.sql
-- Criterio para límite de reservas activas simultáneas (UNIDAD vs USUARIO vs AMBOS)

ALTER TABLE reglas_reservas_condominio
ADD COLUMN IF NOT EXISTS criterio_limite_activas VARCHAR(20) NOT NULL DEFAULT 'UNIDAD'
CHECK (criterio_limite_activas IN ('UNIDAD', 'USUARIO', 'AMBOS'));
