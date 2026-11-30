-- Migration: 011_transparencia_alertas.sql
-- Dominio: Configuración de alertas de vencimiento (RF-07) y Transparencia de gastos (Rendición de cuentas)

CREATE TABLE IF NOT EXISTS configuracion_alertas (
    condominio_id BIGINT PRIMARY KEY REFERENCES condominios(id) ON DELETE CASCADE,
    dias_aviso_vencimiento INTEGER NOT NULL DEFAULT 5 CHECK (dias_aviso_vencimiento >= 0 AND dias_aviso_vencimiento <= 60),
    notificar_mora BOOLEAN NOT NULL DEFAULT TRUE,
    enviar_email BOOLEAN NOT NULL DEFAULT FALSE,
    ultima_ejecucion TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS egresos_transparencia (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    condominio_id BIGINT NOT NULL REFERENCES condominios(id) ON DELETE CASCADE,
    concepto VARCHAR(200) NOT NULL,
    categoria VARCHAR(50) NOT NULL DEFAULT 'MANTENIMIENTO' CHECK (categoria IN ('SUELDOS', 'MANTENIMIENTO', 'JARDINERIA', 'SERVICIOS_COMUNES', 'REPARACIONES', 'OTRO')),
    proveedor VARCHAR(150),
    monto NUMERIC(12,2) NOT NULL CHECK (monto >= 0),
    fecha_gasto DATE NOT NULL DEFAULT CURRENT_DATE,
    comprobante_url TEXT,
    notas TEXT,
    registrado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_egresos_transparencia_condo ON egresos_transparencia(condominio_id);
CREATE INDEX IF NOT EXISTS idx_egresos_transparencia_fecha ON egresos_transparencia(fecha_gasto);
