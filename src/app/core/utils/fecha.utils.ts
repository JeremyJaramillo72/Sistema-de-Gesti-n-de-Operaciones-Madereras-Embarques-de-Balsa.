export const ZONA_HORARIA_ECUADOR = 'America/Guayaquil';

/**
 * Formatea una instancia de Date a cadena 'YYYY-MM-DD' en la zona horaria oficial de Ecuador (UTC-5).
 * Evita el salto al día siguiente que produce `.toISOString()` a partir de las 19:00 hora Ecuador.
 */
export function formatearFechaEcuador(fecha: Date = new Date()): string {
  try {
    const partes = new Intl.DateTimeFormat('en-US', {
      timeZone: ZONA_HORARIA_ECUADOR,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(fecha);

    const year = partes.find(p => p.type === 'year')?.value;
    const month = partes.find(p => p.type === 'month')?.value;
    const day = partes.find(p => p.type === 'day')?.value;

    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback determinista UTC-5 (Ecuador continental no usa horario de verano)
  }

  const utcMenos5 = new Date(fecha.getTime() - 5 * 60 * 60 * 1000);
  const y = utcMenos5.getUTCFullYear();
  const m = String(utcMenos5.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utcMenos5.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Devuelve la fecha actual de Ecuador en formato 'YYYY-MM-DD'.
 */
export function obtenerFechaHoyEcuador(): string {
  return formatearFechaEcuador(new Date());
}

/**
 * Resta una cantidad de días calendario a una fecha 'YYYY-MM-DD' sin verse afectada por zona horaria.
 */
export function restarDiasFechaEcuador(dias: number, fechaBaseStr: string = obtenerFechaHoyEcuador()): string {
  const [y, m, d] = fechaBaseStr.split('-').map(Number);
  if (!y || !m || !d) return fechaBaseStr;
  const base = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  base.setUTCDate(base.getUTCDate() - dias);
  const yr = base.getUTCFullYear();
  const mo = String(base.getUTCMonth() + 1).padStart(2, '0');
  const da = String(base.getUTCDate()).padStart(2, '0');
  return `${yr}-${mo}-${da}`;
}

/**
 * Devuelve el primer día ('YYYY-MM-01') del mes correspondiente a la fecha de Ecuador dada.
 */
export function obtenerInicioMesEcuador(fechaBaseStr: string = obtenerFechaHoyEcuador()): string {
  const [y, m] = fechaBaseStr.split('-');
  if (!y || !m) return fechaBaseStr;
  return `${y}-${m}-01`;
}

/**
 * Convierte un timestamp ISO (como fecha_pago o created_at) a fecha 'YYYY-MM-DD' en hora Ecuador.
 */
export function formatearTimestampAFechaEcuador(isoString?: string): string {
  if (!isoString) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoString)) return isoString;
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return isoString.split('T')[0] || '';
  }
  return formatearFechaEcuador(parsed);
}

/**
 * Devuelve el día de la semana en español para una fecha 'YYYY-MM-DD' sin desfase horario.
 */
export function obtenerDiaSemanaEcuador(fechaStr: string): string {
  if (!fechaStr) return '';
  const partes = fechaStr.split('-');
  if (partes.length !== 3) return '';
  const y = parseInt(partes[0], 10);
  const m = parseInt(partes[1], 10) - 1;
  const d = parseInt(partes[2], 10);
  const fecha = new Date(Date.UTC(y, m, d, 12, 0, 0));
  const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  return dias[fecha.getUTCDay()] || '';
}

/**
 * Devuelve la fecha larga formateada en español en hora Ecuador (ej. "Martes, 1 de diciembre de 2026").
 */
export function obtenerFechaLargaEcuador(fecha: Date = new Date()): string {
  const opciones: Intl.DateTimeFormatOptions = {
    timeZone: ZONA_HORARIA_ECUADOR,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  };
  const fechaStr = fecha.toLocaleDateString('es-EC', opciones);
  return fechaStr.charAt(0).toUpperCase() + fechaStr.slice(1);
}

/**
 * Devuelve la hora actual en formato HH:mm:ss en zona horaria Ecuador.
 */
export function obtenerHoraEcuador(fecha: Date = new Date()): string {
  return fecha.toLocaleTimeString('es-EC', {
    timeZone: ZONA_HORARIA_ECUADOR,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

/**
 * Devuelve fecha y hora legible en zona horaria Ecuador (para registro de último acceso).
 */
export function obtenerFechaHoraEcuador(fecha: Date = new Date()): string {
  return fecha.toLocaleString('es-EC', {
    timeZone: ZONA_HORARIA_ECUADOR
  });
}
