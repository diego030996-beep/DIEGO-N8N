// Prueba de punta a punta de la API con una base temporal.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-')), P = 3917, B = `http://localhost:${P}/api/`;
const srv = spawn('node', ['--disable-warning=ExperimentalWarning', 'server.js'], { env: { ...process.env, PORT: P, CLINICA_DATOS: dir }, stdio: 'ignore' });
let ck = '';
const api = async (u, m = 'GET', b) => { const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json', cookie: ck }, body: b ? JSON.stringify(b) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) ck = sc.split(';')[0]; return { s: r.status, d: await r.json().catch(() => null) }; };
const hoy = new Date().toLocaleDateString('sv');
try {
  for (let i = 0; i < 40; i++) { try { await fetch(B + 'estado'); break; } catch { await new Promise(r => setTimeout(r, 150)); } }
  assert.equal((await api('pacientes')).s, 401);
  assert.equal((await api('configurar', 'POST', { clave: '123' })).s, 400);
  assert.equal((await api('configurar', 'POST', { nombre: 'Dra', clave: 'secreta1' })).s, 200);
  assert.equal((await api('configurar', 'POST', { nombre: 'X', clave: 'secreta2' })).s, 403);
  const doc = (await api('doctores', 'POST', { nombre: 'Dr. Ortega', especialidad: 'Ortodoncia', comision_pct: 40 })).d.id;
  const pac = (await api('pacientes', 'POST', { nombre: 'Ana López', telefono: '5512345678', alergias: 'Penicilina' })).d.id;
  assert.equal((await api('pacientes', 'POST', { telefono: '1' })).s, 400);
  const tr = (await api('tratamientos', 'POST', { paciente_id: pac, doctor_id: doc, nombre: 'Ortodoncia', total: 10000 })).d.id;
  assert.equal((await api('pagos', 'POST', { paciente_id: pac, tratamiento_id: tr, monto: -5, fecha: hoy })).s, 400);
  await api('pagos', 'POST', { paciente_id: pac, tratamiento_id: tr, monto: 2500, fecha: hoy });
  await api('pagos', 'POST', { paciente_id: pac, tratamiento_id: tr, monto: 1500, fecha: hoy, metodo: 'tarjeta' });
  // citas y empalme
  const c1 = await api('citas', 'POST', { paciente_id: pac, doctor_id: doc, fecha: hoy, hora: '10:00', duracion: 60 }); assert.equal(c1.s, 200);
  assert.equal((await api('citas', 'POST', { paciente_id: pac, doctor_id: doc, fecha: hoy, hora: '10:30' })).s, 409);
  assert.equal((await api('citas?forzar=1', 'POST', { paciente_id: pac, doctor_id: doc, fecha: hoy, hora: '10:30' })).s, 200);
  assert.equal((await api('citas', 'POST', { paciente_id: pac, doctor_id: doc, fecha: hoy, hora: '11:00' })).s, 200);
  await api('notas', 'POST', { paciente_id: pac, fecha: hoy, texto: 'Se colocan brackets' });
  await api('gastos', 'POST', { tipo: 'fijo', categoria: 'Renta', concepto: 'Renta', monto: 8000, fecha: hoy });
  await api('gastos', 'POST', { tipo: 'variable', concepto: 'Resina', monto: 700, fecha: hoy });
  await api('pagos_doctores', 'POST', { doctor_id: doc, monto: 500, fecha: hoy });
  const r = (await api('resumen')).d;
  assert.equal(r.ingresos, 4000); assert.equal(r.gFijos, 8000); assert.equal(r.gVar, 700); assert.equal(r.pagoDocs, 500); assert.equal(r.porCobrar, 6000);
  assert.equal(r.utilidad, 4000 - 8000 - 700 - 500);
  assert.equal(r.doctores[0].comision_total, 1600); assert.equal(r.doctores[0].pendiente, 1100);
  const ex = (await api('expediente/' + pac)).d; assert.equal(ex.tratamientos[0].pagado, 4000); assert.equal(ex.notas.length, 1);
  assert.equal((await api('pacientes')).d[0].saldo, 6000);
  assert.equal((await api(`tratamientos/${tr}`, 'DELETE')).s, 409);
  // recepción no ve gastos ni resumen
  assert.equal((await api('usuarios', 'POST', { usuario: 'recep', nombre: 'Rec', clave: 'abcdef', rol: 'recepcion' })).s, 200);
  const adminCk = ck; ck = '';
  assert.equal((await api('login', 'POST', { usuario: 'recep', clave: 'mala' })).s, 401);
  assert.equal((await api('login', 'POST', { usuario: 'recep', clave: 'abcdef' })).s, 200);
  assert.equal((await api('gastos')).s, 403); assert.equal((await api('resumen')).s, 403); assert.equal((await api('usuarios')).s, 403);
  assert.equal((await api('pacientes')).s, 200); assert.equal((await api(`pacientes/${pac}`, 'DELETE')).s, 403);
  ck = adminCk; assert.equal((await api(`pacientes/${pac}`, 'DELETE')).s, 200); assert.equal((await api('pacientes')).d.length, 0);
  assert.equal((await api('respaldo', 'POST')).s, 200);
  console.log('✔ todas las pruebas pasaron');
} catch (e) { console.error('✘', e); process.exitCode = 1; } finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
