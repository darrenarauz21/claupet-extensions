// subtitulos.mjs — convierte la alineación por carácter que devuelve ElevenLabs
// (with-timestamps) en subtítulos SRT: bloques de hasta dos líneas que cortan en
// fin de frase y en las pausas de la voz.

const MAX_LINEA = 42;
const MAX_BLOQUE = MAX_LINEA * 2;
const PAUSA_CORTE = 0.5;   // s de silencio entre palabras que abren un bloque nuevo
const DURACION_MINIMA = 0.8;

export function palabras(alineacion) {
  const c = alineacion.characters;
  const ini = alineacion.character_start_times_seconds;
  const fin = alineacion.character_end_times_seconds;
  const out = [];
  let actual = null;
  for (let i = 0; i < c.length; i++) {
    if (/\s/.test(c[i])) {
      if (actual) out.push(actual);
      actual = null;
      continue;
    }
    if (!actual) actual = { texto: '', ini: ini[i], fin: fin[i] };
    actual.texto += c[i];
    actual.fin = fin[i];
  }
  if (actual) out.push(actual);
  return out;
}

// desfase = segundo del video final en que empieza a sonar esta narración.
export function bloques(lista, desfase = 0) {
  const out = [];
  let b = null;
  for (let i = 0; i < lista.length; i++) {
    const p = lista[i];
    if (b && b.texto.length + 1 + p.texto.length > MAX_BLOQUE) {
      out.push(b);
      b = null;
    }
    if (!b) b = { texto: p.texto, ini: p.ini + desfase, fin: p.fin + desfase };
    else {
      b.texto += ' ' + p.texto;
      b.fin = p.fin + desfase;
    }
    const sig = lista[i + 1];
    const finDeFrase = /[.!?…:;]["»”)]*$/.test(p.texto);
    const pausa = sig && sig.ini - p.fin >= PAUSA_CORTE;
    if (finDeFrase || pausa) {
      out.push(b);
      b = null;
    }
  }
  if (b) out.push(b);
  // Un bloque muy corto parpadea: se estira sin pisar al siguiente.
  for (let i = 0; i < out.length; i++) {
    const tope = out[i + 1] ? out[i + 1].ini : Infinity;
    out[i].fin = Math.min(Math.max(out[i].fin, out[i].ini + DURACION_MINIMA), tope);
  }
  return out;
}

function partirLineas(texto) {
  if (texto.length <= MAX_LINEA) return texto;
  const mitad = texto.length / 2;
  let corte = -1;
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] === ' ' && (corte < 0 || Math.abs(i - mitad) < Math.abs(corte - mitad))) corte = i;
  }
  return corte < 0 ? texto : texto.slice(0, corte) + '\n' + texto.slice(corte + 1);
}

function tiempo(segundos) {
  const ms = Math.max(0, Math.round(segundos * 1000));
  const dos = (n) => String(n).padStart(2, '0');
  const h = Math.floor(ms / 3600000);
  const m = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  return `${dos(h)}:${dos(m)}:${dos(s)},${String(ms % 1000).padStart(3, '0')}`;
}

export function srt(lista) {
  return lista.map((b, i) => `${i + 1}\n${tiempo(b.ini)} --> ${tiempo(b.fin)}\n${partirLineas(b.texto)}\n`).join('\n');
}
