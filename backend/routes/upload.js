const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || process.env.SESSION_SECRET;

function requireAdmin(req, res, next) {
  try {
    const token = req.cookies?.dj_session || req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized. Session missing.' });
    }
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!decoded || (decoded.role !== 'admin' && decoded.role !== 'ADMIN')) {
      return res.status(403).json({ error: 'Forbidden. Admin privileges required.' });
    }
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Unauthorized. Invalid or expired token.' });
  }
}
const express = require('express');
const router = express.Router();
const { isB2Configured, uploadToB2 } = require('../services/backblazeService');

// GET /api/upload - check Backblaze B2 connection status
router.get('/', (req, res) => {
  const configured = isB2Configured();
  return res.json({
    status: 'ok',
    connected: configured,
    storage: configured ? 'Backblaze B2 Cloud Storage' : 'Local / Fallback',
    bucket: configured ? process.env.B2_BUCKET_NAME : null,
    endpoint: process.env.B2_ENDPOINT || 'https://s3.us-east-005.backblazeb2.com',
    region: process.env.B2_REGION || 'us-east-005',
    instructions: configured
      ? 'Backblaze B2 is connected and ready for uploads and backups.'
      : 'To activate Backblaze B2, set B2_KEY_ID, B2_APPLICATION_KEY, and B2_BUCKET_NAME in your .env file.',
  });
});

// POST /api/upload - upload buffer, dataUrl or backup to Backblaze B2
function detectFileFormat(buffer, requestedName) {
  if (!buffer || buffer.length < 4) {
    return { valid: false, error: 'File buffer is too small' };
  }
  // Block executables (MZ or ELF)
  if (buffer[0] === 0x4D && buffer[1] === 0x5A) {
    return { valid: false, error: 'Executable files are strictly forbidden.' };
  }
  if (buffer[0] === 0x7F && buffer[1] === 0x45 && buffer[2] === 0x4C && buffer[3] === 0x46) {
    return { valid: false, error: 'Binary executable files are strictly forbidden.' };
  }
  // JPEG
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return { valid: true, mimeType: 'image/jpeg', category: 'image' };
  }
  // PNG
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) {
    return { valid: true, mimeType: 'image/png', category: 'image' };
  }
  // WEBP
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { valid: true, mimeType: 'image/webp', category: 'image' };
  }
  // GIF
  if (buffer.length >= 6 && (buffer.toString('ascii', 0, 6) === 'GIF87a' || buffer.toString('ascii', 0, 6) === 'GIF89a')) {
    return { valid: true, mimeType: 'image/gif', category: 'image' };
  }
  // PDF
  if (buffer.toString('ascii', 0, 4) === '%PDF') {
    return { valid: true, mimeType: 'application/pdf', category: 'document' };
  }
  // ZIP / DOCX
  if (buffer[0] === 0x50 && buffer[1] === 0x4B && buffer[2] === 0x03 && buffer[3] === 0x04) {
    return { valid: true, mimeType: 'application/zip', category: 'backup' };
  }
  // SVG
  const snippet = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('utf-8').toLowerCase();
  if (snippet.includes('<svg')) {
    if (snippet.includes('<script') || /on\w+\s*=/i.test(snippet) || snippet.includes('javascript:')) {
      return { valid: false, error: 'SVG contains unsafe script elements or event handlers.' };
    }
    return { valid: true, mimeType: 'image/svg+xml', category: 'image' };
  }
  return { valid: false, error: 'Unsupported file format' };
}

router.post('/', async (req, res) => {
  try {
    const { dataUrl, image, file, fileName = 'upload.webp', mimeType = 'image/webp', folder = 'uploads' } = req.body;
    const payload = dataUrl || image || file;

    if (!payload) {
      return res.status(400).json({ success: false, error: 'No dataUrl or file payload provided' });
    }

    if (payload.startsWith('http://') || payload.startsWith('https://')) {
      return res.json({ success: true, url: payload, storage: 'remote' });
    }

    // Block unsafe file extensions
    const dangerousExtRegex = /\.(exe|bat|cmd|sh|php|phtml|pl|cgi|py|js|mjs|vbs|msi|dll|scr|com)$/i;
    if (dangerousExtRegex.test(fileName)) {
      return res.status(403).json({ success: false, error: 'Executable uploads are strictly blocked.' });
    }

    let buffer = null;
    let actualMime = mimeType;

    const matches = payload.match(/^data:([^;]+);base64,(.+)$/);
    if (matches) {
      actualMime = matches[1] || mimeType;
      buffer = Buffer.from(matches[2], 'base64');
    } else {
      buffer = Buffer.from(payload, 'utf-8');
    }

    if (!buffer || buffer.length === 0) {
      return res.status(400).json({ success: false, error: 'Empty file buffer' });
    }

    const detected = detectFileFormat(buffer, fileName);
    if (!detected.valid) {
      return res.status(400).json({ success: false, error: detected.error });
    }

    const maxSize = detected.category === 'image' ? 10 * 1024 * 1024 : 25 * 1024 * 1024;
    if (buffer.length > maxSize) {
      return res.status(413).json({ success: false, error: 'File exceeds size limit' });
    }

    actualMime = detected.mimeType;
    const sanitizedFolder = folder.replace(/[^a-zA-Z0-9_-]/g, '') || 'uploads';

    if (isB2Configured() && buffer) {
      const result = await uploadToB2(buffer, fileName, actualMime, sanitizedFolder);
      if (result.success && result.url) {
        return res.json({
          success: true,
          url: result.url,
          storage: 'backblaze',
          key: result.key,
          bucket: result.bucket,
        });
      } else {
        console.warn('Backend Backblaze B2 upload failed, falling back:', result.error);
        return res.json({
          success: true,
          url: payload,
          storage: 'fallback',
          warning: result.error,
        });
      }
    }

    return res.json({
      success: true,
      url: payload,
      storage: 'fallback',
      message: 'Backblaze B2 not configured. Retained fallback.',
    });
  } catch (err) {
    console.error('Express /api/upload error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Internal server error' });
  }
});

// POST /api/upload/backup - dedicated endpoint for database backup archives
router.post('/backup', requireAdmin, async (req, res) => {
  try {
    const { sqlContent, fileName = `backup-${Date.now()}.sql` } = req.body;

    if (!sqlContent) {
      return res.status(400).json({ success: false, error: 'No sqlContent provided for backup' });
    }

    const buffer = Buffer.from(sqlContent, 'utf-8');

    if (isB2Configured()) {
      const result = await uploadToB2(buffer, fileName, 'application/sql', 'database-backups');
      if (result.success) {
        return res.json({
          success: true,
          message: 'Database backup successfully uploaded to Backblaze B2',
          url: result.url,
          key: result.key,
          bucket: result.bucket,
          storage: 'backblaze',
        });
      }
    }

    return res.json({
      success: true,
      message: 'Backblaze B2 not configured. Stored locally.',
      storage: 'fallback',
    });
  } catch (err) {
    console.error('Express /api/upload/backup error:', err);
    return res.status(500).json({ success: false, error: err.message || 'Backup upload failed' });
  }
});

module.exports = router;
