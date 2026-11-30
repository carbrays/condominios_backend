const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const env = require('../config/env');

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.heic']);
const ALLOWED_SUBFOLDERS = new Set(['comprobantes', 'recibos', 'documentos', 'fotografias', 'qrs', 'egresos', 'condominios', 'areas_comunes']);
const ENCRYPTED_SUBFOLDERS = new Set(['documentos']);
const ENC_MAGIC = Buffer.from('ENCv1'); // 5 bytes magic header for AES-256-GCM at rest

function getEncryptionKey() {
  return crypto.createHash('sha256').update(String(env.ENCRYPTION.key)).digest();
}

function encryptBuffer(plainBuffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([ENC_MAGIC, iv, authTag, encrypted]);
}

function decryptBuffer(rawBuffer) {
  if (!rawBuffer || rawBuffer.length < ENC_MAGIC.length + 12 + 16) {
    return rawBuffer;
  }
  if (!rawBuffer.subarray(0, ENC_MAGIC.length).equals(ENC_MAGIC)) {
    // Archivo antiguo guardado sin cifrar: retornar tal cual para retrocompatibilidad
    return rawBuffer;
  }
  const offset = ENC_MAGIC.length;
  const iv = rawBuffer.subarray(offset, offset + 12);
  const authTag = rawBuffer.subarray(offset + 12, offset + 28);
  const ciphertext = rawBuffer.subarray(offset + 28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function getMimeTypeByExt(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.heic') return 'image/heic';
  return 'image/jpeg';
}

class StorageService {
  constructor() {
    this.driver = env.STORAGE.driver;
    this.localPath = env.STORAGE.localPath;
    this.baseUrl = env.STORAGE.baseUrl;

    if (this.driver === 'local') {
      if (!fs.existsSync(this.localPath)) {
        fs.mkdirSync(this.localPath, { recursive: true });
      }
      // Subdirectorios para comprobantes, recibos, etc.
      ALLOWED_SUBFOLDERS.forEach(sub => {
        const subPath = path.join(this.localPath, sub);
        if (!fs.existsSync(subPath)) {
          fs.mkdirSync(subPath, { recursive: true });
        }
      });
    }
  }

  /**
   * Guarda un archivo y retorna su URL relativa o accesible con sanitización de seguridad
   */
  async saveFile(file, subfolder = 'documentos') {
    if (!file) return null;

    // Validación y sanitización estricta de subcarpeta (prevención de path traversal)
    const cleanSubfolder = ALLOWED_SUBFOLDERS.has(subfolder) ? subfolder : 'documentos';

    if (this.driver === 'local') {
      let ext = path.extname(file.originalname || '').toLowerCase();
      // Si la extensión no está permitida, validar si es imagen o pdf según mimetype
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        if (file.mimetype === 'application/pdf') ext = '.pdf';
        else if (file.mimetype === 'image/jpeg') ext = '.jpg';
        else if (file.mimetype === 'image/png') ext = '.png';
        else if (file.mimetype === 'image/webp') ext = '.webp';
        else {
          throw new Error(`Extensión o tipo de archivo no permitido por política de seguridad: ${ext}`);
        }
      }

      const safeRandom = Math.random().toString(36).substring(2, 10);
      const filename = `${Date.now()}_${safeRandom}${ext}`;
      const targetDir = path.join(this.localPath, cleanSubfolder);
      const targetPath = path.join(targetDir, filename);

      let contentBuffer = null;
      if (file.buffer) {
        contentBuffer = file.buffer;
      } else if (file.path) {
        contentBuffer = fs.readFileSync(file.path);
        fs.unlinkSync(file.path);
      }

      if (contentBuffer) {
        const finalBuffer = ENCRYPTED_SUBFOLDERS.has(cleanSubfolder)
          ? encryptBuffer(contentBuffer)
          : contentBuffer;
        fs.writeFileSync(targetPath, finalBuffer);
      }

      return `/uploads/${cleanSubfolder}/${filename}`;
    }

    // Driver extensible para R2 / S3
    throw new Error(`Driver de almacenamiento no implementado: ${this.driver}`);
  }

  /**
   * Lee y descifra (si aplica) un archivo almacenado localmente
   */
  readFileDecrypted(relativePath) {
    const fullPath = this.getLocalFilePath(relativePath);
    if (!fullPath) return null;
    const rawBuffer = fs.readFileSync(fullPath);
    return {
      buffer: decryptBuffer(rawBuffer),
      mimeType: getMimeTypeByExt(fullPath),
      fileName: path.basename(fullPath)
    };
  }

  /**
   * Obtiene la ruta física local si existe
   */
  getLocalFilePath(relativePath) {
    if (!relativePath) return null;
    const cleanPath = path.normalize(relativePath.replace(/^\/?uploads\//, '')).replace(/^(\.\.[\/\\])+/, '');
    const fullPath = path.resolve(this.localPath, cleanPath);
    return fs.existsSync(fullPath) ? fullPath : null;
  }

  /**
   * Elimina un archivo
   */
  async deleteFile(relativePath) {
    if (!relativePath) return;
    if (this.driver === 'local') {
      const fullPath = this.getLocalFilePath(relativePath);
      if (fullPath && fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    }
  }
}

module.exports = new StorageService();
