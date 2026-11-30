const http = require('http');
const fs = require('fs');
const path = require('path');
const app = require('./app');
const env = require('./config/env');
const { initSocket } = require('./services/socket.service');
const { pool } = require('./config/db');
const transparenciaAlertasService = require('./modules/finanzas/transparencia_alertas.service');
const finanzasService = require('./modules/finanzas/finanzas.service');
const { serviciosService } = require('./modules/servicios/servicios.service');

const server = http.createServer(app);

// Inicializar Socket.IO
initSocket(server);

/**
 * Ejecuta automáticamente cualquier migración SQL pendiente al arrancar
 */
async function runPendingMigrations() {
  let client;
  try {
    client = await pool.connect();
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        filename VARCHAR(255) UNIQUE NOT NULL,
        executed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const migrationsDir = path.join(__dirname, '../database/migrations');
    if (fs.existsSync(migrationsDir)) {
      const files = fs.readdirSync(migrationsDir)
        .filter(f => f.endsWith('.sql'))
        .sort();

      for (const file of files) {
        const { rows } = await client.query(
          'SELECT filename FROM schema_migrations WHERE filename = $1',
          [file]
        );

        if (rows.length === 0) {
          console.log(`[MIGRATION AUTO] Aplicando migración pendiente: ${file}...`);
          const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
          await client.query('BEGIN');
          await client.query(sql);
          await client.query(
            'INSERT INTO schema_migrations (filename) VALUES ($1)',
            [file]
          );
          await client.query('COMMIT');
          console.log(`[MIGRATION AUTO] ✓ ${file} ejecutada con éxito.`);
        }
      }
    }
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('[MIGRATION AUTO ERROR] Error al aplicar migraciones automáticas:', error.message);
  } finally {
    if (client) client.release();
  }
}

// Probar conexión a la base de datos al arrancar y correr migraciones pendientes
pool.query('SELECT NOW()')
  .then(async () => {
    console.log('[POSTGRESQL] Conexión a la base de datos establecida exitosamente.');
    await runPendingMigrations();
  })
  .catch((err) => {
    console.warn('[POSTGRESQL WARNING] No se pudo conectar de inmediato a la base de datos:', err.message);
  });

server.listen(env.PORT, () => {
  console.log(`=======================================================`);
  console.log(`  SISTEMA INTEGRAL DE GESTIÓN DE CONDOMINIOS - BACKEND `);
  console.log(`  Servidor activo en: http://localhost:${env.PORT}        `);
  console.log(`  Entorno: ${env.NODE_ENV}                               `);
  console.log(`  Socket.IO: Activo                                    `);
  console.log(`=======================================================`);

  // Job diario automático para Alertas de Vencimiento/Mora (RF-07), Recibos de Servicios (RF-10) y Expensas Mensuales (RF-05)
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  setInterval(() => {
    transparenciaAlertasService.ejecutarAlertasTodosCondominios().catch((err) => {
      console.error('[ALERTAS CRON ERROR]', err.message);
    });
    serviciosService.ejecutarRecordatoriosVencimientoTodos().catch((err) => {
      console.error('[SERVICIOS CRON ERROR]', err.message);
    });
    finanzasService.ejecutarGeneracionAutomaticaMensual().catch((err) => {
      console.error('[FINANZAS CRON ERROR]', err.message);
    });
  }, ONE_DAY_MS);
});

module.exports = server;
