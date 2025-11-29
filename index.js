const path = require('path');
const fs = require('fs/promises');
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const { PrismaPg } = require('@prisma/adapter-pg');
const {
  PrismaClient,
  ProjectStatus,
  DefectType,
  AttachmentType,
} = require('@prisma/client');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || 'http://localhost:3000';
const UPLOAD_DIR = path.isAbsolute(process.env.UPLOAD_DIR || '')
  ? process.env.UPLOAD_DIR
  : path.join(__dirname, process.env.UPLOAD_DIR || 'uploads');
const DEFAULT_ADMIN_EMAIL = process.env.DEFAULT_ADMIN_EMAIL || 'admin@example.com';
const DEFAULT_ADMIN_PASSWORD = process.env.DEFAULT_ADMIN_PASSWORD || 'admin123';

app.use(cors({ origin: FRONTEND_ORIGIN, credentials: true }));
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(UPLOAD_DIR));

function normalizeStatus(value) {
  if (!value) return undefined;
  const v = value.toString().toUpperCase().replace(/\s+/g, '_');
  return ProjectStatus[v] || undefined;
}

function normalizeDefect(value) {
  if (!value) return undefined;
  const v = value.toString().toUpperCase();
  return DefectType[v] || undefined;
}

function normalizeAttachmentType(value) {
  if (!value) return undefined;
  const v = value.toString().toUpperCase();
  return AttachmentType[v] || undefined;
}

function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    return next();
  } catch (e) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
}

async function ensureUploadsDir() {
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
}

async function ensureAdmin() {
  const existing = await prisma.user.findUnique({ where: { email: DEFAULT_ADMIN_EMAIL } });
  if (existing) return;
  const passwordHash = await bcrypt.hash(DEFAULT_ADMIN_PASSWORD, 10);
  await prisma.user.create({
    data: {
      email: DEFAULT_ADMIN_EMAIL,
      passwordHash,
      role: 'admin',
    },
  });
  console.log(`Seeded admin user ${DEFAULT_ADMIN_EMAIL} / ${DEFAULT_ADMIN_PASSWORD}`);
}

function buildProjectData(payload) {
  const data = {
    id: payload.id,
    name: payload.name,
    owner: payload.owner,
    status: normalizeStatus(payload.status) || ProjectStatus.ON_PROGRESS,
    defectType: normalizeDefect(payload.defectType),
    floor: typeof payload.floor === 'number' ? payload.floor : Number(payload.floor) || 0,
    zone: payload.zone,
    asDetail: payload.asDetail,
    progress: typeof payload.progress === 'number' ? payload.progress : 0,
    timerHours:
      typeof payload.timerHours === 'number'
        ? payload.timerHours
        : payload.timerHours === null
        ? null
        : undefined,
    photoBeforeUrl: payload.photoBeforeUrl || payload.photoBefore || null,
    photoAfterUrl: payload.photoAfterUrl || payload.photoAfter || null,
  };
  if (payload.createdAt) data.createdAt = new Date(payload.createdAt);
  if (payload.updatedAt) data.updatedAt = new Date(payload.updatedAt);
  return data;
}

app.get('/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Database not reachable' });
  }
});

app.post('/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return res.status(401).json({ error: 'Invalid credentials' });
  const token = jwt.sign({ sub: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '12h' });
  return res.json({ token, user: { id: user.id, email: user.email, role: user.role } });
});

app.post('/auth/logout', (req, res) => {
  return res.json({ ok: true });
});

app.get('/projects', auth, async (req, res) => {
  const where = {};
  const status = normalizeStatus(req.query.status);
  const defectType = normalizeDefect(req.query.defectType);
  const floor = req.query.floor ? Number(req.query.floor) : undefined;
  if (status) where.status = status;
  if (defectType) where.defectType = defectType;
  if (!Number.isNaN(floor)) where.floor = floor;
  const projects = await prisma.project.findMany({
    where,
    include: { attachments: true },
    orderBy: { updatedAt: 'desc' },
  });
  res.json(projects);
});

app.post('/projects', auth, async (req, res) => {
  const {
    id,
    name,
    owner,
    status,
    defectType,
    floor,
    zone,
    asDetail,
    progress,
    timerHours,
    photoBeforeUrl,
    photoAfterUrl,
  } = req.body || {};

  if (!id || !name || !owner || !defectType || typeof floor !== 'number' || !zone || !asDetail) {
    return res.status(400).json({ error: 'id, name, owner, defectType, floor, zone, asDetail are required' });
  }

  const data = {
    id,
    name,
    owner,
    status: normalizeStatus(status) || ProjectStatus.ON_PROGRESS,
    defectType: normalizeDefect(defectType),
    floor,
    zone,
    asDetail,
    progress: typeof progress === 'number' ? progress : 0,
    timerHours: typeof timerHours === 'number' ? timerHours : null,
    photoBeforeUrl: photoBeforeUrl || null,
    photoAfterUrl: photoAfterUrl || null,
  };

  if (!data.defectType) return res.status(400).json({ error: 'Invalid defectType' });

  try {
    const created = await prisma.project.create({ data });
    return res.status(201).json(created);
  } catch (e) {
    if (e.code === 'P2002') return res.status(409).json({ error: 'Project id already exists' });
    console.error('Create project error', e);
    return res.status(500).json({ error: 'Server error' });
  }
});

// Bulk upsert (replace) projects
app.put('/projects', auth, async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : Array.isArray(req.body) ? req.body : null;
  if (!rows) return res.status(400).json({ error: 'rows[] required' });
  try {
    const operations = rows.map((row) =>
      prisma.project.upsert({
        where: { id: row.id },
        create: buildProjectData(row),
        update: buildProjectData(row),
      })
    );
    await prisma.$transaction(operations);
    return res.json({ ok: true, count: operations.length });
  } catch (e) {
    console.error('Bulk upsert projects error', e);
    return res.status(500).json({ error: 'Server error' });
  }
});

app.put('/projects/:id', auth, async (req, res) => {
  const { id } = req.params;
  const {
    name,
    owner,
    status,
    defectType,
    floor,
    zone,
    asDetail,
    progress,
    timerHours,
    photoBeforeUrl,
    photoAfterUrl,
  } = req.body || {};

  const data = {};
  if (name) data.name = name;
  if (owner) data.owner = owner;
  if (status) {
    const s = normalizeStatus(status);
    if (!s) return res.status(400).json({ error: 'Invalid status' });
    data.status = s;
  }
  if (defectType) {
    const d = normalizeDefect(defectType);
    if (!d) return res.status(400).json({ error: 'Invalid defectType' });
    data.defectType = d;
  }
  if (typeof floor === 'number') data.floor = floor;
  if (zone) data.zone = zone;
  if (asDetail) data.asDetail = asDetail;
  if (typeof progress === 'number') data.progress = progress;
  if (typeof timerHours === 'number' || timerHours === null) data.timerHours = timerHours;
  if (photoBeforeUrl !== undefined) data.photoBeforeUrl = photoBeforeUrl;
  if (photoAfterUrl !== undefined) data.photoAfterUrl = photoAfterUrl;

  if (!Object.keys(data).length) return res.status(400).json({ error: 'No fields to update' });

  try {
    const updated = await prisma.project.update({ where: { id }, data, include: { attachments: true } });
    return res.json(updated);
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Project not found' });
    console.error('Update project error', e);
    return res.status(500).json({ error: 'Server error' });
  }
});

app.post('/attachments', auth, async (req, res) => {
  const { projectId, type, url, withTimestamp = true, tsFormat, tsPosition, atISO } = req.body || {};
  if (!projectId || !type || !url) return res.status(400).json({ error: 'projectId, type, url required' });
  const typeNorm = normalizeAttachmentType(type);
  if (!typeNorm) return res.status(400).json({ error: 'Invalid attachment type' });
  try {
    const attachment = await prisma.attachment.create({
      data: {
        projectId,
        type: typeNorm,
        url,
        withTimestamp: Boolean(withTimestamp),
        tsFormat: tsFormat || null,
        tsPosition: tsPosition || null,
        atISO: atISO ? new Date(atISO) : null,
      },
    });
    const projectUpdate = {};
    if (typeNorm === AttachmentType.BEFORE) projectUpdate.photoBeforeUrl = url;
    if (typeNorm === AttachmentType.AFTER) projectUpdate.photoAfterUrl = url;
    if (Object.keys(projectUpdate).length) {
      projectUpdate.updatedAt = new Date();
      await prisma.project.update({ where: { id: projectId }, data: projectUpdate });
    }
    return res.status(201).json({ attachment });
  } catch (e) {
    if (e.code === 'P2003' || e.code === 'P2025') return res.status(404).json({ error: 'Project not found' });
    console.error('Create attachment error', e);
    return res.status(500).json({ error: 'Server error' });
  }
});

app.post('/upload', auth, async (req, res) => {
  const { dataUrl } = req.body || {};
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return res.status(400).json({ error: 'dataUrl image required' });
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
  if (!match) return res.status(400).json({ error: 'Unsupported data URL' });
  const ext = match[1] === 'png' ? 'png' : 'jpg';
  const b64 = match[2];
  try {
    await ensureUploadsDir();
    const buffer = Buffer.from(b64, 'base64');
    const filename = `photo_${Date.now()}_${Math.random().toString(16).slice(2)}.${ext}`;
    const filePath = path.join(UPLOAD_DIR, filename);
    await fs.writeFile(filePath, buffer);
    const url = `/uploads/${filename}`;
    return res.status(201).json({ url });
  } catch (e) {
    console.error('Upload error', e);
    return res.status(500).json({ error: 'Upload failed' });
  }
});

process.on('SIGINT', async () => {
  await prisma.$disconnect();
  process.exit(0);
});

async function start() {
  await ensureUploadsDir();
  await ensureAdmin();
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

start().catch((e) => {
  console.error('Failed to start server', e);
  process.exit(1);
});
