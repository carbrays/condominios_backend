-- Migration: 014_reglas_reservas.sql
-- Configuración de políticas y reglas para reservas de áreas comunes por condominio

CREATE TABLE IF NOT EXISTS reglas_reservas_condominio (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    condominio_id BIGINT NOT NULL UNIQUE REFERENCES condominios(id) ON DELETE CASCADE,
    bloquear_morosos BOOLEAN NOT NULL DEFAULT TRUE,
    dias_tolerancia_mora INT NOT NULL DEFAULT 0,
    max_reservas_activas_por_unidad INT NOT NULL DEFAULT 2,
    anticipacion_minima_horas INT NOT NULL DEFAULT 0,
    anticipacion_maxima_dias INT NOT NULL DEFAULT 30,
    permitir_cancelacion_horas INT NOT NULL DEFAULT 12,
    mensaje_personalizado_bloqueo TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_reglas_reservas_condominio ON reglas_reservas_condominio(condominio_id);
