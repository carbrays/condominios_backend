-- Migration: 013_areas_comunes_foto.sql
-- Agrega columna foto_url a areas_comunes para almacenar la fotografía del espacio común

ALTER TABLE areas_comunes
ADD COLUMN IF NOT EXISTS foto_url TEXT;
