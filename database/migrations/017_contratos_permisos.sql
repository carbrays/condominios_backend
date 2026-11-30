-- Migration: 017_contratos_permisos.sql
-- Agrega columna de permisos granulares a contratos_residencia

ALTER TABLE contratos_residencia
  ADD COLUMN IF NOT EXISTS permisos JSONB NOT NULL DEFAULT '{"reservar_areas": true, "autorizar_visitas": true, "reportar_incidencias": true}'::jsonb;
