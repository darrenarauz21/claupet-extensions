// red.mjs — fetch con tiempo límite y errores que la persona entiende, para
// los proveedores de sonido. Sin dependencias: fetch de Node 18+.

export class ErrorSonido extends Error {}

export const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Un valor de ajuste sin configurar puede llegar vacío o sin sustituir.
export const ajuste = (nombre) => {
  const v = (process.env[nombre] || '').trim();
  return v && !v.includes('${') && !v.startsWith('{setting:') ? v : '';
};

export async function pedir(url, { metodo = 'GET', cabeceras = {}, cuerpo, limite = 60000, quien = 'el servicio' } = {}) {
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), limite);
  let res;
  try {
    res = await fetch(url, {
      method: metodo,
      headers: { ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...cabeceras },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
      signal: control.signal,
      redirect: 'error',
    });
  } catch (e) {
    throw new ErrorSonido(e.name === 'AbortError' ? `${quien} no respondió a tiempo` : `no se pudo conectar con ${quien}: ${e.cause?.code || e.message}`);
  } finally {
    clearTimeout(reloj);
  }
  if (!res.ok) {
    const texto = (await res.text().catch(() => '')).slice(0, 400);
    const pista = res.status === 401 ? ' (clave inválida o que falta)' : res.status === 429 ? ' (cola llena o límite de uso)' : '';
    throw new ErrorSonido(`${quien} respondió ${res.status}${pista}${texto ? ': ' + texto : ''}`);
  }
  return res;
}
