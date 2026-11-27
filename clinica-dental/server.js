// Clínica Dental — servidor local. Sin dependencias: Node 22+ (SQLite incluido).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(AQUI, 'public');
const DATOS = process.env.CLINICA_DATOS || path.join(AQUI, 'datos');
const PUERTO = Number(process.env.PORT || 3000);
fs.mkdirSync(path.join(DATOS, 'respaldos'), { recursive: true });

const db = new DatabaseSync(path.join(DATOS, 'clinica.db'));
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS usuarios(id INTEGER PRIMARY KEY, usuario TEXT UNIQUE, nombre TEXT, rol TEXT, sal TEXT, hash TEXT, activo INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS sesiones(token TEXT PRIMARY KEY, usuario_id INTEGER, expira INTEGER);
CREATE TABLE IF NOT EXISTS pacientes(id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, telefono TEXT, email TEXT, fecha_nacimiento TEXT, sexo TEXT, direccion TEXT, ocupacion TEXT, contacto_emergencia TEXT, alergias TEXT, enfermedades TEXT, medicamentos TEXT, antecedentes TEXT, notas TEXT, activo INTEGER DEFAULT 1, creado TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS doctores(id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, especialidad TEXT, telefono TEXT, cedula TEXT, comision_pct REAL DEFAULT 0, activo INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS citas(id INTEGER PRIMARY KEY, paciente_id INTEGER NOT NULL REFERENCES pacientes(id), doctor_id INTEGER REFERENCES doctores(id), fecha TEXT NOT NULL, hora TEXT NOT NULL, duracion INTEGER DEFAULT 30, motivo TEXT, estado TEXT DEFAULT 'programada', notas TEXT);
CREATE TABLE IF NOT EXISTS tratamientos(id INTEGER PRIMARY KEY, paciente_id INTEGER NOT NULL REFERENCES pacientes(id), doctor_id INTEGER REFERENCES doctores(id), nombre TEXT NOT NULL, diente TEXT, total REAL DEFAULT 0, estado TEXT DEFAULT 'en curso', fecha_inicio TEXT, notas TEXT);
CREATE TABLE IF NOT EXISTS pagos(id INTEGER PRIMARY KEY, paciente_id INTEGER NOT NULL REFERENCES pacientes(id), tratamiento_id INTEGER REFERENCES tratamientos(id), cita_id INTEGER REFERENCES citas(id), monto REAL NOT NULL, metodo TEXT DEFAULT 'efectivo', fecha TEXT NOT NULL, notas TEXT);
CREATE TABLE IF NOT EXISTS notas(id INTEGER PRIMARY KEY, paciente_id INTEGER NOT NULL REFERENCES pacientes(id), doctor_id INTEGER REFERENCES doctores(id), cita_id INTEGER REFERENCES citas(id), fecha TEXT NOT NULL, tipo TEXT DEFAULT 'nota clínica', texto TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gastos(id INTEGER PRIMARY KEY, tipo TEXT NOT NULL, categoria TEXT, concepto TEXT NOT NULL, monto REAL NOT NULL, fecha TEXT NOT NULL, proveedor TEXT, metodo TEXT DEFAULT 'efectivo');
CREATE TABLE IF NOT EXISTS pagos_doctores(id INTEGER PRIMARY KEY, doctor_id INTEGER NOT NULL REFERENCES doctores(id), monto REAL NOT NULL, fecha TEXT NOT NULL, concepto TEXT);
CREATE INDEX IF NOT EXISTS i_citas ON citas(fecha); CREATE INDEX IF NOT EXISTS i_pagos ON pagos(fecha);
`);

// ---- tablas expuestas por la API genérica -------------------------------------------------
// roles: quién puede tocarlas. 'r' = recepción también, 'a' = solo administrador.
const T = {
  pacientes: { cols: 'nombre telefono email fecha_nacimiento sexo direccion ocupacion contacto_emergencia alergias enfermedades medicamentos antecedentes notas', req: ['nombre'], soft: true, acceso: 'r' },
  doctores: { cols: 'nombre especialidad telefono cedula comision_pct', req: ['nombre'], soft: true, acceso: 'r', escribe: 'a' },
  citas: { cols: 'paciente_id doctor_id fecha hora duracion motivo estado notas', req: ['paciente_id', 'fecha', 'hora'], acceso: 'r' },
  tratamientos: { cols: 'paciente_id doctor_id nombre diente total estado fecha_inicio notas', req: ['paciente_id', 'nombre'], acceso: 'r' },
  pagos: { cols: 'paciente_id tratamiento_id cita_id monto metodo fecha notas', req: ['paciente_id', 'monto', 'fecha'], acceso: 'r' },
  notas: { cols: 'paciente_id doctor_id cita_id fecha tipo texto', req: ['paciente_id', 'texto', 'fecha'], acceso: 'r' },
  gastos: { cols: 'tipo categoria concepto monto fecha proveedor metodo', req: ['tipo', 'concepto', 'monto', 'fecha'], acceso: 'a' },
  pagos_doctores: { cols: 'doctor_id monto fecha concepto', req: ['doctor_id', 'monto', 'fecha'], acceso: 'a' },
};
for (const t of Object.values(T)) t.cols = t.cols.split(' ');

// ---- utilidades ---------------------------------------------------------------------------
const hoy = () => new Date().toLocaleDateString('sv');
const json = (res, code, obj, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); };
class Err extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const hash = (pw, sal) => crypto.scryptSync(pw, sal, 32).toString('hex');
const limpia = v => (v === '' || v === undefined ? null : v);
const leerCuerpo = req => new Promise((ok, no) => {
  let b = ''; req.on('data', d => { b += d; if (b.length > 2e6) { no(new Err(413, 'Demasiado grande')); req.destroy(); } });
  req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch { no(new Err(400, 'JSON inválido')); } });
});
const cookie = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(c => c[0]));
function ipsLocales() {
  const r = [];
  for (const lista of Object.values(os.networkInterfaces())) for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) r.push(i.address);
  return r;
}
const intentos = new Map(); // límite simple de intentos de login por IP

function usuarioDe(req) {
  const tk = cookie(req).sid; if (!tk) return null;
  const s = db.prepare('SELECT u.id,u.usuario,u.nombre,u.rol FROM sesiones s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token=? AND s.expira>? AND u.activo=1').get(tk, Date.now());
  return s || null;
}
function abrirSesion(res, uid) {
  const tk = crypto.randomBytes(32).toString('hex');
  const dias = 30;
  db.prepare('INSERT INTO sesiones VALUES(?,?,?)').run(tk, uid, Date.now() + dias * 864e5);
  return { 'Set-Cookie': `sid=${tk}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${dias * 86400}` };
}

// ---- consultas ----------------------------------------------------------------------------
const SQL_TRAT = `SELECT t.*, p.nombre paciente, d.nombre doctor,
  COALESCE((SELECT SUM(monto) FROM pagos WHERE tratamiento_id=t.id),0) pagado
  FROM tratamientos t JOIN pacientes p ON p.id=t.paciente_id LEFT JOIN doctores d ON d.id=t.doctor_id`;

function listar(tabla, q) {
  const w = [], a = [];
  const f = (col, val, op = '=') => { w.push(`${col}${op}?`); a.push(val); };
  switch (tabla) {
    case 'pacientes': {
      w.push('p.activo=1');
      if (q.q) { w.push('(p.nombre LIKE ? OR p.telefono LIKE ?)'); a.push(`%${q.q}%`, `%${q.q}%`); }
      return db.prepare(`SELECT p.*, (SELECT MAX(fecha) FROM citas WHERE paciente_id=p.id AND estado='atendida') ultima_visita,
        COALESCE((SELECT SUM(total) FROM tratamientos WHERE paciente_id=p.id AND estado!='cancelado'),0) -
        COALESCE((SELECT SUM(monto) FROM pagos WHERE paciente_id=p.id),0) saldo
        FROM pacientes p WHERE ${w.join(' AND ')} ORDER BY p.nombre LIMIT 500`).all(...a);
    }
    case 'doctores': return db.prepare('SELECT * FROM doctores WHERE activo=1 ORDER BY nombre').all();
    case 'citas':
      if (q.desde) f('c.fecha', q.desde, '>='); if (q.hasta) f('c.fecha', q.hasta, '<=');
      if (q.paciente_id) f('c.paciente_id', q.paciente_id); if (q.doctor_id) f('c.doctor_id', q.doctor_id);
      return db.prepare(`SELECT c.*, p.nombre paciente, p.telefono telefono, d.nombre doctor FROM citas c JOIN pacientes p ON p.id=c.paciente_id LEFT JOIN doctores d ON d.id=c.doctor_id
        ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY c.fecha, c.hora`).all(...a);
    case 'tratamientos':
      if (q.paciente_id) f('t.paciente_id', q.paciente_id); if (q.estado) f('t.estado', q.estado);
      return db.prepare(`${SQL_TRAT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY t.id DESC`).all(...a);
    case 'pagos':
      if (q.paciente_id) f('g.paciente_id', q.paciente_id); if (q.desde) f('g.fecha', q.desde, '>='); if (q.hasta) f('g.fecha', q.hasta, '<=');
      return db.prepare(`SELECT g.*, p.nombre paciente, t.nombre tratamiento FROM pagos g JOIN pacientes p ON p.id=g.paciente_id LEFT JOIN tratamientos t ON t.id=g.tratamiento_id
        ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY g.fecha DESC, g.id DESC LIMIT 1000`).all(...a);
    case 'notas':
      if (q.paciente_id) f('n.paciente_id', q.paciente_id);
      return db.prepare(`SELECT n.*, d.nombre doctor FROM notas n LEFT JOIN doctores d ON d.id=n.doctor_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY n.fecha DESC, n.id DESC`).all(...a);
    case 'gastos':
      if (q.desde) f('fecha', q.desde, '>='); if (q.hasta) f('fecha', q.hasta, '<='); if (q.tipo) f('tipo', q.tipo);
      return db.prepare(`SELECT * FROM gastos ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY fecha DESC, id DESC LIMIT 1000`).all(...a);
    case 'pagos_doctores':
      if (q.doctor_id) f('g.doctor_id', q.doctor_id);
      return db.prepare(`SELECT g.*, d.nombre doctor FROM pagos_doctores g JOIN doctores d ON d.id=g.doctor_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY g.fecha DESC, g.id DESC LIMIT 1000`).all(...a);
  }
}

function validar(tabla, d, parcial) {
  const cfg = T[tabla], out = {};
  for (const c of cfg.cols) if (c in d) out[c] = limpia(d[c]);
  if (!parcial) for (const r of cfg.req) if (out[r] == null) throw new Err(400, `Falta: ${r}`);
  for (const c of ['monto', 'total', 'comision_pct', 'duracion']) if (c in out && out[c] != null) { out[c] = Number(out[c]); if (!Number.isFinite(out[c]) || (c !== 'total' && out[c] < 0)) throw new Err(400, `${c} inválido`); }
  if (tabla === 'pagos' && out.monto != null && out.monto <= 0) throw new Err(400, 'El monto debe ser mayor a 0');
  if (tabla === 'doctores' && out.comision_pct != null && out.comision_pct > 100) throw new Err(400, 'Comisión máxima 100%');
  for (const c of ['fecha', 'fecha_inicio', 'fecha_nacimiento']) if (out[c] && !/^\d{4}-\d{2}-\d{2}$/.test(out[c])) throw new Err(400, `${c} inválida`);
  if (out.hora && !/^\d{2}:\d{2}$/.test(out.hora)) throw new Err(400, 'hora inválida');
  return out;
}

function choque(c, idActual) {
  if (!c.doctor_id || ['cancelada', 'no asistió'].includes(c.estado)) return null;
  const min = h => +h.slice(0, 2) * 60 + +h.slice(3);
  const ini = min(c.hora), fin = ini + (c.duracion || 30);
  const otras = db.prepare("SELECT c.*, p.nombre paciente FROM citas c JOIN pacientes p ON p.id=c.paciente_id WHERE doctor_id=? AND fecha=? AND estado NOT IN ('cancelada','no asistió') AND c.id!=?").all(c.doctor_id, c.fecha, idActual || 0);
  return otras.find(o => min(o.hora) < fin && ini < min(o.hora) + (o.duracion || 30)) || null;
}

function resumen(mes) {
  const desde = `${mes}-01`, hasta = `${mes}-31`;
  const n = (sql, ...a) => db.prepare(sql).get(...a).v || 0;
  const ingresos = n('SELECT SUM(monto) v FROM pagos WHERE fecha BETWEEN ? AND ?', desde, hasta);
  const porMetodo = db.prepare('SELECT metodo, SUM(monto) total FROM pagos WHERE fecha BETWEEN ? AND ? GROUP BY metodo').all(desde, hasta);
  const gFijos = n("SELECT SUM(monto) v FROM gastos WHERE tipo='fijo' AND fecha BETWEEN ? AND ?", desde, hasta);
  const gVar = n("SELECT SUM(monto) v FROM gastos WHERE tipo='variable' AND fecha BETWEEN ? AND ?", desde, hasta);
  const pagoDocs = n('SELECT SUM(monto) v FROM pagos_doctores WHERE fecha BETWEEN ? AND ?', desde, hasta);
  const porCobrar = n(`SELECT SUM(MAX(total - pagado,0)) v FROM (SELECT t.total, COALESCE((SELECT SUM(monto) FROM pagos WHERE tratamiento_id=t.id),0) pagado FROM tratamientos t WHERE estado!='cancelado')`);
  const citas = db.prepare('SELECT estado, COUNT(*) n FROM citas WHERE fecha BETWEEN ? AND ? GROUP BY estado').all(desde, hasta);
  const porCategoria = db.prepare('SELECT tipo, categoria, SUM(monto) total FROM gastos WHERE fecha BETWEEN ? AND ? GROUP BY tipo, categoria ORDER BY total DESC').all(desde, hasta);
  const doctores = db.prepare(`SELECT d.id, d.nombre, d.especialidad, d.comision_pct,
      COALESCE((SELECT SUM(p.monto) FROM pagos p JOIN tratamientos t ON t.id=p.tratamiento_id WHERE t.doctor_id=d.id),0) cobrado_total,
      COALESCE((SELECT SUM(p.monto) FROM pagos p JOIN tratamientos t ON t.id=p.tratamiento_id WHERE t.doctor_id=d.id AND p.fecha BETWEEN ? AND ?),0) cobrado_mes,
      COALESCE((SELECT SUM(monto) FROM pagos_doctores WHERE doctor_id=d.id),0) pagado_total
      FROM doctores d WHERE d.activo=1 ORDER BY d.nombre`).all(desde, hasta)
    .map(d => ({ ...d, comision_mes: d.cobrado_mes * d.comision_pct / 100, comision_total: d.cobrado_total * d.comision_pct / 100, pendiente: d.cobrado_total * d.comision_pct / 100 - d.pagado_total }));
  return { mes, ingresos, porMetodo, gFijos, gVar, pagoDocs, utilidad: ingresos - gFijos - gVar - pagoDocs, porCobrar, citas, porCategoria, doctores };
}

// ---- rutas de API -------------------------------------------------------------------------
async function api(req, res, url) {
  const ruta = url.pathname.replace(/^\/api\//, '').split('/');
  const q = Object.fromEntries(url.searchParams);
  const m = req.method;

  // sin sesión
  if (ruta[0] === 'estado') {
    const hay = db.prepare('SELECT COUNT(*) n FROM usuarios').get().n > 0;
    return json(res, 200, { configurado: hay, usuario: usuarioDe(req) });
  }
  if (ruta[0] === 'login' && m === 'POST') {
    const ip = req.socket.remoteAddress, reg = intentos.get(ip) || { n: 0, t: 0 };
    if (reg.n >= 8 && Date.now() - reg.t < 60000) throw new Err(429, 'Demasiados intentos. Espera un minuto.');
    const d = await leerCuerpo(req);
    const u = db.prepare('SELECT * FROM usuarios WHERE usuario=? AND activo=1').get(String(d.usuario || '').toLowerCase());
    if (!u || !crypto.timingSafeEqual(Buffer.from(hash(String(d.clave || ''), u.sal)), Buffer.from(u.hash))) {
      intentos.set(ip, { n: reg.n + 1, t: Date.now() }); throw new Err(401, 'Usuario o contraseña incorrectos');
    }
    intentos.delete(ip);
    return json(res, 200, { ok: true, usuario: { id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol } }, abrirSesion(res, u.id));
  }
  if (ruta[0] === 'configurar' && m === 'POST') { // primer arranque: crea al administrador
    if (db.prepare('SELECT COUNT(*) n FROM usuarios').get().n > 0) throw new Err(403, 'Ya está configurado');
    const d = await leerCuerpo(req);
    if (!d.clave || String(d.clave).length < 6) throw new Err(400, 'La contraseña debe tener al menos 6 caracteres');
    const sal = crypto.randomBytes(16).toString('hex');
    const r = db.prepare("INSERT INTO usuarios(usuario,nombre,rol,sal,hash) VALUES('admin',?, 'admin',?,?)").run(d.nombre || 'Administrador', sal, hash(String(d.clave), sal));
    return json(res, 200, { ok: true }, abrirSesion(res, Number(r.lastInsertRowid)));
  }

  const yo = usuarioDe(req);
  if (!yo) throw new Err(401, 'Inicia sesión');
  const admin = yo.rol === 'admin';
  const soloAdmin = () => { if (!admin) throw new Err(403, 'Solo el administrador'); };

  if (ruta[0] === 'logout' && m === 'POST') { db.prepare('DELETE FROM sesiones WHERE token=?').run(cookie(req).sid); return json(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; Path=/; Max-Age=0' }); }
  if (ruta[0] === 'info') return json(res, 200, { puerto: PUERTO, ips: ipsLocales(), hoy: hoy(), yo });
  if (ruta[0] === 'resumen') { soloAdmin(); return json(res, 200, resumen(/^\d{4}-\d{2}$/.test(q.mes) ? q.mes : hoy().slice(0, 7))); }

  if (ruta[0] === 'expediente') {
    const id = Number(ruta[1]);
    const paciente = db.prepare('SELECT * FROM pacientes WHERE id=? AND activo=1').get(id);
    if (!paciente) throw new Err(404, 'Paciente no encontrado');
    return json(res, 200, { paciente, citas: listar('citas', { paciente_id: id }).reverse(), tratamientos: listar('tratamientos', { paciente_id: id }), pagos: listar('pagos', { paciente_id: id }), notas: listar('notas', { paciente_id: id }) });
  }
  if (ruta[0] === 'respaldo') {
    soloAdmin();
    const nombre = `clinica-${hoy()}-${Date.now()}.db`, destino = path.join(DATOS, 'respaldos', nombre);
    db.exec(`VACUUM INTO '${destino.replace(/'/g, "''")}'`);
    if (m === 'POST') return json(res, 200, { ok: true, archivo: nombre });
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${nombre}"` });
    return fs.createReadStream(destino).pipe(res);
  }
  if (ruta[0] === 'usuarios') {
    soloAdmin();
    if (m === 'GET') return json(res, 200, db.prepare('SELECT id,usuario,nombre,rol,activo FROM usuarios ORDER BY id').all());
    if (m === 'POST') {
      const d = await leerCuerpo(req), usr = String(d.usuario || '').toLowerCase().trim();
      if (!/^[a-z0-9._-]{3,30}$/.test(usr)) throw new Err(400, 'Usuario: 3-30 letras/números');
      if (!d.clave || d.clave.length < 6) throw new Err(400, 'La contraseña debe tener al menos 6 caracteres');
      if (db.prepare('SELECT 1 FROM usuarios WHERE usuario=?').get(usr)) throw new Err(409, 'Ese usuario ya existe');
      const sal = crypto.randomBytes(16).toString('hex');
      db.prepare('INSERT INTO usuarios(usuario,nombre,rol,sal,hash) VALUES(?,?,?,?,?)').run(usr, d.nombre || usr, d.rol === 'admin' ? 'admin' : 'recepcion', sal, hash(d.clave, sal));
      return json(res, 200, { ok: true });
    }
    if (m === 'DELETE') { // desactivar
      const id = Number(ruta[1]); if (id === yo.id) throw new Err(400, 'No puedes desactivarte a ti mismo');
      db.prepare('UPDATE usuarios SET activo=0 WHERE id=?').run(id); db.prepare('DELETE FROM sesiones WHERE usuario_id=?').run(id);
      return json(res, 200, { ok: true });
    }
  }
  if (ruta[0] === 'clave' && m === 'POST') {
    const d = await leerCuerpo(req), u = db.prepare('SELECT * FROM usuarios WHERE id=?').get(yo.id);
    if (hash(String(d.actual || ''), u.sal) !== u.hash) throw new Err(400, 'La contraseña actual no coincide');
    if (!d.nueva || d.nueva.length < 6) throw new Err(400, 'La nueva contraseña debe tener al menos 6 caracteres');
    const sal = crypto.randomBytes(16).toString('hex');
    db.prepare('UPDATE usuarios SET sal=?, hash=? WHERE id=?').run(sal, hash(d.nueva, sal), yo.id);
    return json(res, 200, { ok: true });
  }

  // CRUD genérico
  const tabla = ruta[0], cfg = T[tabla];
  if (!cfg) throw new Err(404, 'No existe');
  if (cfg.acceso === 'a') soloAdmin();
  if (m !== 'GET' && cfg.escribe === 'a') soloAdmin();
  if (m === 'GET') return json(res, 200, listar(tabla, q));
  if (m === 'POST') {
    const d = validar(tabla, await leerCuerpo(req), false);
    if (tabla === 'citas') { const c = choque(d); if (c && !q.forzar) throw new Err(409, `Choca con ${c.paciente} a las ${c.hora}`); }
    const cols = Object.keys(d);
    const r = db.prepare(`INSERT INTO ${tabla}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...cols.map(c => d[c]));
    return json(res, 200, { ok: true, id: Number(r.lastInsertRowid) });
  }
  const id = Number(ruta[1]); if (!id) throw new Err(400, 'Falta id');
  if (m === 'PUT') {
    const d = validar(tabla, await leerCuerpo(req), true), cols = Object.keys(d);
    if (!cols.length) return json(res, 200, { ok: true });
    if (tabla === 'citas') { const act = { ...db.prepare('SELECT * FROM citas WHERE id=?').get(id), ...d }; const c = choque(act, id); if (c && !q.forzar) throw new Err(409, `Choca con ${c.paciente} a las ${c.hora}`); }
    db.prepare(`UPDATE ${tabla} SET ${cols.map(c => c + '=?').join(',')} WHERE id=?`).run(...cols.map(c => d[c]), id);
    return json(res, 200, { ok: true });
  }
  if (m === 'DELETE') {
    if (cfg.soft) { soloAdmin(); db.prepare(`UPDATE ${tabla} SET activo=0 WHERE id=?`).run(id); }
    else {
      if (tabla === 'tratamientos' && db.prepare('SELECT 1 FROM pagos WHERE tratamiento_id=?').get(id)) throw new Err(409, 'Tiene pagos registrados; márcalo como cancelado');
      if (tabla === 'citas') db.prepare('UPDATE pagos SET cita_id=NULL WHERE cita_id=?').run(id), db.prepare('UPDATE notas SET cita_id=NULL WHERE cita_id=?').run(id);
      if (['pagos', 'gastos', 'pagos_doctores', 'notas'].includes(tabla)) soloAdmin();
      db.prepare(`DELETE FROM ${tabla} WHERE id=?`).run(id);
    }
    return json(res, 200, { ok: true });
  }
  throw new Err(405, 'Método no permitido');
}

// ---- servidor -----------------------------------------------------------------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let f = path.normalize(path.join(PUBLIC, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
    if (!f.startsWith(PUBLIC) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUBLIC, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    if (!(e instanceof Err)) console.error(e);
    if (!res.headersSent) json(res, e instanceof Err ? e.code : 500, { error: e instanceof Err ? e.message : 'Error interno' });
  }
});

// respaldo automático diario (conserva los últimos 30)
function respaldoAuto() {
  const dir = path.join(DATOS, 'respaldos'), nombre = `auto-${hoy()}.db`;
  if (!fs.existsSync(path.join(dir, nombre))) { try { db.exec(`VACUUM INTO '${path.join(dir, nombre).replace(/'/g, "''")}'`); } catch (e) { console.error('Respaldo:', e.message); } }
  const autos = fs.readdirSync(dir).filter(x => x.startsWith('auto-')).sort();
  for (const v of autos.slice(0, -30)) fs.unlinkSync(path.join(dir, v));
  db.prepare('DELETE FROM sesiones WHERE expira<?').run(Date.now());
}
respaldoAuto(); setInterval(respaldoAuto, 6 * 3600e3).unref();

server.listen(PUERTO, '0.0.0.0', () => {
  console.log('\n  Clínica Dental en marcha\n');
  console.log(`  En esta computadora:  http://localhost:${PUERTO}`);
  for (const ip of ipsLocales()) console.log(`  Otras PCs / celulares: http://${ip}:${PUERTO}`);
  console.log('\n  (Deja esta ventana abierta mientras uses el sistema)\n');
});
