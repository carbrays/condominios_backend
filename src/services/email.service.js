const nodemailer = require('nodemailer');
const env = require('../config/env');

class EmailService {
  constructor() {
    this.transporter = null;
    if (env.SMTP.host && env.SMTP.user && env.SMTP.pass) {
      this.transporter = nodemailer.createTransport({
        host: env.SMTP.host,
        port: env.SMTP.port,
        secure: env.SMTP.secure,
        auth: {
          user: env.SMTP.user,
          pass: env.SMTP.pass
        }
      });
    } else {
      console.log('[EMAIL] Modo desarrollo activo (credenciales SMTP no configuradas).');
    }
  }

  /**
   * Envía un correo electrónico; si SMTP no está configurado, simula el envío en logs
   */
  async sendMail({ to, subject, text, html }) {
    if (!to) return { sent: false, reason: 'NO_RECIPIENT' };

    if (!this.transporter) {
      console.log(`[EMAIL MOCK] Para: ${to} | Asunto: ${subject} | Mensaje: ${text || ''}`);
      return { sent: true, mock: true };
    }

    try {
      const info = await this.transporter.sendMail({
        from: env.SMTP.from,
        to,
        subject,
        text,
        html: html || `<p>${(text || '').replace(/\n/g, '<br>')}</p>`
      });
      return { sent: true, messageId: info.messageId };
    } catch (error) {
      console.error('[EMAIL ERROR] Error enviando correo:', error.message);
      return { sent: false, error: error.message };
    }
  }
}

module.exports = new EmailService();
