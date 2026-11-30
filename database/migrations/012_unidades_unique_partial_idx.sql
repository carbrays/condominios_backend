-- Migration: 012_unidades_unique_partial_idx.sql
-- Permitir reutilizar códigos de unidades eliminadas lógicamente (soft delete)

ALTER TABLE unidades DROP CONSTRAINT IF EXISTS uq_condominio_codigo_unidad;

CREATE UNIQUE INDEX IF NOT EXISTS uq_condominio_codigo_unidad_activo
ON unidades (condominio_id, codigo)
WHERE deleted_at IS NULL;
