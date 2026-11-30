-- Migration: 015_reservas_pagos_comprobantes.sql
-- Modalidad flexible de pagos para reservas (QR + comprobante o cargo a expensa)

ALTER TABLE reservas
ADD COLUMN IF NOT EXISTS metodo_pago VARCHAR(30) DEFAULT 'QR_TRANSFERENCIA',
ADD COLUMN IF NOT EXISTS comprobante_url TEXT,
ADD COLUMN IF NOT EXISTS referencia_pago VARCHAR(100),
ADD COLUMN IF NOT EXISTS monto_garantia NUMERIC(10,2) DEFAULT 0.00,
ADD COLUMN IF NOT EXISTS cargo_adicional_id BIGINT REFERENCES cargos_adicionales(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS validado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS fecha_validacion TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS motivo_rechazo TEXT;

CREATE INDEX IF NOT EXISTS idx_reservas_estado ON reservas(estado);
CREATE INDEX IF NOT EXISTS idx_reservas_metodo_pago ON reservas(metodo_pago);
