const { query } = require('../../config/db');

class DocumentosRepository {
  async listar(condominioId, { unidad_id, persona_id, tipo_documento } = {}) {
    let sql = `
      SELECT d.*,
             u.codigo as unidad_codigo,
             concat(p.nombres, ' ', p.apellidos) as persona_nombre,
             p.ci as persona_ci
      FROM documentos_legales d
      LEFT JOIN unidades u ON d.unidad_id = u.id
      LEFT JOIN personas p ON d.persona_id = p.id
      WHERE d.condominio_id = $1
    `;
    const params = [condominioId];
    let idx = 2;

    if (unidad_id) {
      sql += ` AND d.unidad_id = $${idx++}`;
      params.push(unidad_id);
    }
    if (persona_id) {
      sql += ` AND d.persona_id = $${idx++}`;
      params.push(persona_id);
    }
    if (tipo_documento) {
      sql += ` AND d.tipo_documento = $${idx++}`;
      params.push(tipo_documento);
    }

    sql += ` ORDER BY d.created_at DESC, d.id DESC`;
    const { rows } = await query(sql, params);
    return rows;
  }

  async findById(id, condominioId) {
    const { rows } = await query(
      `SELECT * FROM documentos_legales WHERE id = $1 AND condominio_id = $2`,
      [id, condominioId]
    );
    return rows[0] || null;
  }

  async create(data) {
    const { rows } = await query(
      `INSERT INTO documentos_legales (condominio_id, unidad_id, persona_id, tipo_documento, titulo, archivo_url, privado, subido_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *;`,
      [
        data.condominio_id,
        data.unidad_id || null,
        data.persona_id || null,
        data.tipo_documento,
        data.titulo,
        data.archivo_url,
        data.privado !== false,
        data.subido_por || null
      ]
    );
    return rows[0];
  }

  async delete(id, condominioId) {
    await query(
      `DELETE FROM documentos_legales WHERE id = $1 AND condominio_id = $2`,
      [id, condominioId]
    );
  }
}

module.exports = new DocumentosRepository();
