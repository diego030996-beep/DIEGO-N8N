# 🦷 Clínica Dental

Sistema para clínica dental que se **instala en una sola computadora**, se usa desde el **navegador**, se comparte en **red local** y se consulta desde el **celular** (misma red Wi-Fi). Sin internet, sin mensualidades, sin `npm install`.

## Instalar (cliente)
1. Instalar [Node.js 22 o superior](https://nodejs.org) (LTS, una sola vez).
2. Copiar esta carpeta a la computadora de la clínica.
3. Doble clic en **`iniciar.bat`** (Windows) o `./iniciar.sh` (Mac/Linux). Se abre el navegador.
4. La primera vez pide crear la contraseña del administrador.

Para otras PCs o celulares: **Ajustes** muestra la dirección (ej. `http://192.168.1.20:3000`). En el celular, "Agregar a pantalla de inicio" lo instala como app.
Si no abre desde otro equipo: permitir el puerto 3000 en el Firewall de Windows. Para que arranque solo, poner un acceso directo de `iniciar.bat` en `shell:startup`.

## Qué incluye (según lo que pidió el cliente)
| Módulo | Qué hace |
|---|---|
| **Agenda** | Calendario por día y doctor, aviso de empalmes, estados de cita, recordatorio por WhatsApp de un toque |
| **Pacientes** | Ficha, alergias destacadas, **expediente**: historial clínico, **notas clínicas**, citas, tratamientos |
| **Tratamientos y pagos** | Costo acordado y **abonos por cita**; barra de avance y saldo; quién debe y cuánto |
| **Doctores / especialistas** | Comisión por doctor, lo cobrado a sus pacientes, **pagos realizados** y pendiente por pagarle |
| **Gastos** | **Fijos y variables**, por categoría y mes |
| **Resumen** | Ingresos − gastos − pagos a doctores = utilidad; por método de pago; por cobrar; imprimible |
| **Ajustes** | Usuarios (administrador / recepción), respaldo, dirección para otros equipos |

Roles: **recepción** no ve gastos, resumen, comisiones ni puede borrar pagos.

## Datos y respaldo
Todo vive en `datos/clinica.db` (un solo archivo SQLite). Se hace copia automática diaria en `datos/respaldos/` (últimos 30) y hay descarga manual en Ajustes. **Para migrar de equipo: copiar la carpeta `datos`.**

## Desarrollo
`npm start` · `npm test` (prueba la API de punta a punta con una base temporal). Variables: `PORT` (3000), `CLINICA_DATOS` (ruta de datos).
Servidor: `server.js` (HTTP + SQLite nativo de Node, sin dependencias). Interfaz: `public/` (HTML/JS plano).

## Pendiente / siguientes pasos
- Odontograma (dibujo por diente) y adjuntar radiografías/fotos al expediente.
- Importar los Excel actuales del cliente (pacientes, pagos, gastos).
- Instalador de un clic con Node incluido (sin que el cliente instale nada) y arranque automático con Windows.
- Recordatorios automáticos, consentimientos informados firmados, recetas imprimibles.
- Acceso desde fuera de la clínica (solo si se requiere; hoy es solo red local).
- Seguridad: está pensado para red local de confianza (HTTP sin cifrar). Contraseñas con scrypt y sesión por cookie.
