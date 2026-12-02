import { Injectable, inject } from '@angular/core';
import type * as ExcelJS from 'exceljs';
import { AuthService } from './auth.service';
import { DataService } from './data.service';
import {
  DescargaMadera,
  EmbarqueTrailer,
  RegistroHoraTrabajada
} from '../models/boya.models';
import {
  obtenerDiaSemanaEcuador,
  obtenerFechaHoyEcuador
} from '../utils/fecha.utils';

export interface BloquePlanillaFila {
  trabajador: string;
  cantidad: number;
  tarifa: number;
  subtotal: number;
  usarFormula: boolean;
  pagado: boolean;
}

export interface BloquePlanilla {
  fecha: string; // YYYY-MM-DD
  etiquetaDerecha: string;
  responsable: string;
  observaciones?: string;
  filas: BloquePlanillaFila[];
}

export interface ResumenPersonalExcel {
  trabajador: string;
  cantidad: number;
  pagado: number;
  pendiente: number;
  total: number;
}

export interface OpcionesExportacionExcel {
  periodoTexto?: string;
  responsableOverride?: string;
  nombreArchivo?: string;
}

const FORMATO_CONTABLE_USD = '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)';
const FORMATO_ENTERO = '#,##0';
const FORMATO_GENERAL = 'General';

@Injectable({
  providedIn: 'root'
})
export class ExcelExportService {
  private authService = inject(AuthService);
  private dataService = inject(DataService);

  private async crearWorkbook(): Promise<ExcelJS.Workbook> {
    const mod = await import('exceljs');
    const Excel = (mod as any).Workbook ? mod : (mod as any).default;
    const wb: ExcelJS.Workbook = new Excel.Workbook();
    wb.creator = 'BoyaControl';
    wb.created = new Date();
    wb.modified = new Date();
    wb.calcProperties.fullCalcOnLoad = true;
    return wb;
  }

  private formatearFechaDMY(fechaStr: string): string {
    if (!fechaStr) return '';
    const partes = fechaStr.split('-');
    if (partes.length !== 3) return fechaStr;
    return `${partes[2]}-${partes[1]}-${partes[0]}`;
  }

  private formatearFechaPlanilla(fechaStr: string): string {
    const dia = obtenerDiaSemanaEcuador(fechaStr).toUpperCase();
    const dmy = this.formatearFechaDMY(fechaStr);
    return dia ? `${dia} ${dmy}` : dmy;
  }

  private obtenerNombreResponsable(usuarioCreador?: string, override?: string): string {
    if (override && override.trim()) {
      const lim = override.trim().toUpperCase();
      return lim.startsWith('SR.') ? lim : `SR. ${lim}`;
    }

    const user = this.authService.usuarioActual();
    const base = (usuarioCreador || user?.nombre || user?.usuario || 'Jeremy').trim();
    const norm = base.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

    if (norm === 'jeremy' || norm.includes('jeremy')) {
      return 'SR. JARAMILLO ACOSTA JEREMY';
    }

    return `SR. ${base.toUpperCase()}`;
  }

  private resolverNombreTrabajador(trabajadorId?: string, fallback?: string): string {
    const lista = this.dataService.todosLosTrabajadores();
    if (trabajadorId) {
      const encontrado = lista.find(t => t.id === trabajadorId);
      if (encontrado) {
        const nom = (encontrado.nombre || '').trim();
        const ali = (encontrado.alias || '').trim();
        const elegido = nom.length >= ali.length ? nom : ali;
        if (elegido) return elegido.toUpperCase();
      }
    }
    return (fallback || 'TRABAJADOR').trim().toUpperCase();
  }

  // =========================================================================
  // 1. EXPORTAR EMBARQUES DE TRÁILERS (.xlsx estilo planilla por bloques)
  // =========================================================================
  public async exportarEmbarquesExcel(
    embarques: EmbarqueTrailer[],
    opciones: OpcionesExportacionExcel = {}
  ): Promise<'shared' | 'downloaded'> {
    const workbook = await this.crearWorkbook();
    const ordenados = [...embarques].sort((a, b) => {
      const cmpFecha = a.fecha.localeCompare(b.fecha);
      if (cmpFecha !== 0) return cmpFecha;
      return (a.created_at || '').localeCompare(b.created_at || '');
    });

    const bloques: BloquePlanilla[] = ordenados.map((e, idx) => {
      const cantTrailers = Number(e.cantidad_trailers || 1);
      const tarifa = Number(e.tarifa_por_persona_trailer || 7);

      const filas: BloquePlanillaFila[] = (e.trabajadores || []).map(t => {
        const montoInd = Number(t.monto_individual || 0);
        const esperado = Number((cantTrailers * tarifa).toFixed(2));
        return {
          trabajador: this.resolverNombreTrabajador(t.trabajador_id, t.trabajador_nombre),
          cantidad: cantTrailers,
          tarifa,
          subtotal: montoInd,
          usarFormula: Math.abs(esperado - montoInd) < 0.01,
          pagado: !!t.pagado
        };
      });

      return {
        fecha: e.fecha,
        etiquetaDerecha: `EMBARQUE #${idx + 1}`,
        responsable: this.obtenerNombreResponsable(e.usuario_creador, opciones.responsableOverride),
        observaciones: e.observaciones,
        filas
      };
    });

    const responsableGlobal = this.obtenerNombreResponsable(undefined, opciones.responsableOverride);
    const periodoTexto = opciones.periodoTexto || this.inferirPeriodoTexto(ordenados.map(e => e.fecha));

    this.construirHojaPlanillaBloques(workbook, {
      nombreHoja: 'Embarques',
      tituloBanner: 'BOYACONTROL  •  PLANILLA DE EMBARQUES DE TRÁILERS',
      etiquetaCantidad: 'TRÁILERS',
      etiquetaTarifa: 'TARIFA',
      etiquetaBloqueSingular: 'embarque',
      etiquetaBloquePlural: 'embarques',
      colorAcentoHex: 'FF1D4ED8',
      colorAcentoSuaveHex: 'FFEFF6FF',
      colorAcentoTextoHex: 'FF1E3A8A',
      bloques,
      periodoTexto,
      responsableGlobal
    });

    const resumenPersonal = this.construirResumenDesdeBloques(bloques);
    this.construirHojaResumenPersonal(
      workbook,
      resumenPersonal,
      'RESUMEN CONSOLIDADO DE EMBARQUES POR TRABAJADOR',
      'TRÁILERS',
      periodoTexto,
      'FF1D4ED8'
    );

    const nombreArchivo = opciones.nombreArchivo || `planilla-embarques-${obtenerFechaHoyEcuador()}.xlsx`;
    return this.descargarOCompartirWorkbook(workbook, nombreArchivo, 'Planilla de Embarques BoyaControl');
  }

  // =========================================================================
  // 2. EXPORTAR HORAS LABORALES (.xlsx estilo planilla por bloques diarios)
  // =========================================================================
  public async exportarHorasExcel(
    horas: RegistroHoraTrabajada[],
    opciones: OpcionesExportacionExcel = {}
  ): Promise<'shared' | 'downloaded'> {
    const workbook = await this.crearWorkbook();
    const bloques = this.agruparHorasEnBloques(horas, opciones.responsableOverride);
    const responsableGlobal = this.obtenerNombreResponsable(undefined, opciones.responsableOverride);
    const periodoTexto = opciones.periodoTexto || this.inferirPeriodoTexto(horas.map(h => h.fecha));

    this.construirHojaPlanillaBloques(workbook, {
      nombreHoja: 'Horas Laborales',
      tituloBanner: 'BOYACONTROL  •  PLANILLA DE HORAS LABORALES',
      etiquetaCantidad: 'HORAS',
      etiquetaTarifa: 'VALOR / H',
      etiquetaBloqueSingular: 'jornada',
      etiquetaBloquePlural: 'jornadas',
      colorAcentoHex: 'FFD97706',
      colorAcentoSuaveHex: 'FFFEF3C7',
      colorAcentoTextoHex: 'FF92400E',
      bloques,
      periodoTexto,
      responsableGlobal
    });

    const resumenPersonal = this.construirResumenDesdeBloques(bloques);
    this.construirHojaResumenPersonal(
      workbook,
      resumenPersonal,
      'RESUMEN CONSOLIDADO DE HORAS LABORALES POR TRABAJADOR',
      'HORAS',
      periodoTexto,
      'FFD97706'
    );

    const nombreArchivo = opciones.nombreArchivo || `planilla-horas-laborales-${obtenerFechaHoyEcuador()}.xlsx`;
    return this.descargarOCompartirWorkbook(workbook, nombreArchivo, 'Planilla de Horas Laborales BoyaControl');
  }

  // =========================================================================
  // 3. EXPORTAR AUDITORÍA COMBINADA DESDE REPORTES (.xlsx multi-hoja)
  // =========================================================================
  public async exportarAuditoriaCombinadaExcel(params: {
    embarques: EmbarqueTrailer[];
    horas: RegistroHoraTrabajada[];
    descargas: DescargaMadera[];
    periodoTexto?: string;
    nombreArchivo?: string;
  }): Promise<'shared' | 'downloaded'> {
    const workbook = await this.crearWorkbook();
    const responsableGlobal = this.obtenerNombreResponsable();
    const todasFechas = [
      ...params.embarques.map(e => e.fecha),
      ...params.horas.map(h => h.fecha),
      ...params.descargas.map(d => d.fecha)
    ];
    const periodoTexto = params.periodoTexto || this.inferirPeriodoTexto(todasFechas);

    const resumenGlobalMap = new Map<string, ResumenPersonalExcel>();
    const acumular = (trabajador: string, cantidad: number, pagado: number, pendiente: number) => {
      const actual = resumenGlobalMap.get(trabajador) || {
        trabajador,
        cantidad: 0,
        pagado: 0,
        pendiente: 0,
        total: 0
      };
      actual.cantidad = Number((actual.cantidad + cantidad).toFixed(2));
      actual.pagado = Number((actual.pagado + pagado).toFixed(2));
      actual.pendiente = Number((actual.pendiente + pendiente).toFixed(2));
      actual.total = Number((actual.pagado + actual.pendiente).toFixed(2));
      resumenGlobalMap.set(trabajador, actual);
    };

    // Hoja 1 (si hay Embarques): Exacto formato de bloques por embarque
    if (params.embarques.length > 0) {
      const ordenados = [...params.embarques].sort((a, b) => {
        const cmpFecha = a.fecha.localeCompare(b.fecha);
        if (cmpFecha !== 0) return cmpFecha;
        return (a.created_at || '').localeCompare(b.created_at || '');
      });

      const bloquesEmb: BloquePlanilla[] = ordenados.map((e, idx) => {
        const cantTrailers = Number(e.cantidad_trailers || 1);
        const tarifa = Number(e.tarifa_por_persona_trailer || 7);

        const filas: BloquePlanillaFila[] = (e.trabajadores || []).map(t => {
          const montoInd = Number(t.monto_individual || 0);
          const esperado = Number((cantTrailers * tarifa).toFixed(2));
          const nom = this.resolverNombreTrabajador(t.trabajador_id, t.trabajador_nombre);
          acumular(nom, 1, t.pagado ? montoInd : 0, t.pagado ? 0 : montoInd);
          return {
            trabajador: nom,
            cantidad: cantTrailers,
            tarifa,
            subtotal: montoInd,
            usarFormula: Math.abs(esperado - montoInd) < 0.01,
            pagado: !!t.pagado
          };
        });

        return {
          fecha: e.fecha,
          etiquetaDerecha: `EMBARQUE #${idx + 1}`,
          responsable: this.obtenerNombreResponsable(e.usuario_creador),
          observaciones: e.observaciones,
          filas
        };
      });

      this.construirHojaPlanillaBloques(workbook, {
        nombreHoja: 'Embarques',
        tituloBanner: 'BOYACONTROL  •  PLANILLA DE EMBARQUES DE TRÁILERS',
        etiquetaCantidad: 'TRÁILERS',
        etiquetaTarifa: 'TARIFA',
        etiquetaBloqueSingular: 'embarque',
        etiquetaBloquePlural: 'embarques',
        colorAcentoHex: 'FF1D4ED8',
        colorAcentoSuaveHex: 'FFEFF6FF',
        colorAcentoTextoHex: 'FF1E3A8A',
        bloques: bloquesEmb,
        periodoTexto,
        responsableGlobal
      });
    }

    // Hoja 2 (si hay Horas Laborales): Exacto formato de bloques diarios
    if (params.horas.length > 0) {
      const bloquesHoras = this.agruparHorasEnBloques(params.horas);
      bloquesHoras.forEach(b => {
        b.filas.forEach(f => {
          acumular(f.trabajador, 1, f.pagado ? f.subtotal : 0, f.pagado ? 0 : f.subtotal);
        });
      });

      this.construirHojaPlanillaBloques(workbook, {
        nombreHoja: 'Horas Laborales',
        tituloBanner: 'BOYACONTROL  •  PLANILLA DE HORAS LABORALES',
        etiquetaCantidad: 'HORAS',
        etiquetaTarifa: 'VALOR / H',
        etiquetaBloqueSingular: 'jornada',
        etiquetaBloquePlural: 'jornadas',
        colorAcentoHex: 'FFD97706',
        colorAcentoSuaveHex: 'FFFEF3C7',
        colorAcentoTextoHex: 'FF92400E',
        bloques: bloquesHoras,
        periodoTexto,
        responsableGlobal
      });
    }

    // Hoja 3 (si hay Bajadas de Carros): Tabla ejecutiva con mismo diseño elegante
    if (params.descargas.length > 0) {
      params.descargas.forEach(d => {
        (d.trabajadores || []).forEach(t => {
          const nom = this.resolverNombreTrabajador(t.trabajador_id, t.trabajador_nombre);
          const montoInd = Number(t.monto_individual || 0);
          acumular(nom, 1, t.pagado ? montoInd : 0, t.pagado ? 0 : montoInd);
        });
      });
      this.construirHojaDescargas(workbook, params.descargas, periodoTexto, responsableGlobal);
    }

    // Hoja Final: Resumen Consolidado por Trabajador
    const resumenLista = Array.from(resumenGlobalMap.values()).sort((a, b) => b.total - a.total);
    const soloEmbarques = params.embarques.length > 0 && params.horas.length === 0 && params.descargas.length === 0;
    const soloHoras = params.horas.length > 0 && params.embarques.length === 0 && params.descargas.length === 0;

    if (soloEmbarques) {
      // Recomputar cantidad real de tráilers para resumen puro de embarques
      const mapTrailers = new Map<string, ResumenPersonalExcel>();
      params.embarques.forEach(e => {
        const c = Number(e.cantidad_trailers || 1);
        (e.trabajadores || []).forEach(t => {
          const nom = this.resolverNombreTrabajador(t.trabajador_id, t.trabajador_nombre);
          const m = Number(t.monto_individual || 0);
          const cur = mapTrailers.get(nom) || { trabajador: nom, cantidad: 0, pagado: 0, pendiente: 0, total: 0 };
          cur.cantidad += c;
          cur.pagado = Number((cur.pagado + (t.pagado ? m : 0)).toFixed(2));
          cur.pendiente = Number((cur.pendiente + (t.pagado ? 0 : m)).toFixed(2));
          cur.total = Number((cur.pagado + cur.pendiente).toFixed(2));
          mapTrailers.set(nom, cur);
        });
      });
      this.construirHojaResumenPersonal(
        workbook,
        Array.from(mapTrailers.values()).sort((a, b) => b.total - a.total),
        'RESUMEN CONSOLIDADO DE EMBARQUES POR TRABAJADOR',
        'TRÁILERS',
        periodoTexto,
        'FF1D4ED8'
      );
    } else if (soloHoras) {
      const mapHoras = new Map<string, ResumenPersonalExcel>();
      params.horas.forEach(h => {
        const nom = this.resolverNombreTrabajador(h.trabajador_id, h.trabajador_nombre);
        const hrs = Number(h.horas || 0);
        const m = Number(h.total_pago || 0);
        const cur = mapHoras.get(nom) || { trabajador: nom, cantidad: 0, pagado: 0, pendiente: 0, total: 0 };
        cur.cantidad = Number((cur.cantidad + hrs).toFixed(2));
        cur.pagado = Number((cur.pagado + (h.pagado ? m : 0)).toFixed(2));
        cur.pendiente = Number((cur.pendiente + (h.pagado ? 0 : m)).toFixed(2));
        cur.total = Number((cur.pagado + cur.pendiente).toFixed(2));
        mapHoras.set(nom, cur);
      });
      this.construirHojaResumenPersonal(
        workbook,
        Array.from(mapHoras.values()).sort((a, b) => b.total - a.total),
        'RESUMEN CONSOLIDADO DE HORAS LABORALES POR TRABAJADOR',
        'HORAS',
        periodoTexto,
        'FFD97706'
      );
    } else {
      this.construirHojaResumenPersonal(
        workbook,
        resumenLista,
        'RESUMEN CONSOLIDADO GENERAL POR TRABAJADOR',
        'REGISTROS',
        periodoTexto,
        'FF0F172A'
      );
    }

    const nombreArchivo = params.nombreArchivo || `auditoria-boyacontrol-${obtenerFechaHoyEcuador()}.xlsx`;
    return this.descargarOCompartirWorkbook(workbook, nombreArchivo, 'Reporte Excel BoyaControl');
  }

  // =========================================================================
  // AGRUPAMIENTO DE HORAS LABORALES POR FECHA (Bloques diarios)
  // =========================================================================
  private agruparHorasEnBloques(horas: RegistroHoraTrabajada[], responsableOverride?: string): BloquePlanilla[] {
    const ordenadas = [...horas].sort((a, b) => {
      const cmpFecha = a.fecha.localeCompare(b.fecha);
      if (cmpFecha !== 0) return cmpFecha;
      return (a.created_at || '').localeCompare(b.created_at || '');
    });

    const gruposPorFecha = new Map<string, RegistroHoraTrabajada[]>();
    for (const h of ordenadas) {
      const list = gruposPorFecha.get(h.fecha) || [];
      list.push(h);
      gruposPorFecha.set(h.fecha, list);
    }

    const bloques: BloquePlanilla[] = [];
    gruposPorFecha.forEach((items, fecha) => {
      const actividadesUnicas = Array.from(
        new Set(items.map(i => (i.actividad || '').trim()).filter(Boolean))
      );
      const etiquetaDerecha =
        actividadesUnicas.length === 1
          ? actividadesUnicas[0].toUpperCase()
          : 'HORAS LABORALES';

      const observacionesUnicas = Array.from(
        new Set(items.map(i => (i.observaciones || '').trim()).filter(Boolean))
      );

      const filas: BloquePlanillaFila[] = items.map(h => {
        const cantHoras = Number(h.horas || 0);
        const tarifa = Number(h.tarifa_por_hora || 2.5);
        const subtotal = Number(h.total_pago || 0);
        const esperado = Number((cantHoras * tarifa).toFixed(2));
        return {
          trabajador: this.resolverNombreTrabajador(h.trabajador_id, h.trabajador_nombre),
          cantidad: cantHoras,
          tarifa,
          subtotal,
          usarFormula: Math.abs(esperado - subtotal) < 0.01,
          pagado: !!h.pagado
        };
      });

      bloques.push({
        fecha,
        etiquetaDerecha,
        responsable: this.obtenerNombreResponsable(items[0]?.usuario_creador, responsableOverride),
        observaciones: observacionesUnicas.join(' • '),
        filas
      });
    });

    return bloques;
  }

  // =========================================================================
  // MOTOR VISUAL DE PLANILLA POR BLOQUES (Elegante y fiel a la referencia)
  // =========================================================================
  private construirHojaPlanillaBloques(
    workbook: ExcelJS.Workbook,
    cfg: {
      nombreHoja: string;
      tituloBanner: string;
      etiquetaCantidad: string;
      etiquetaTarifa: string;
      etiquetaBloqueSingular: string;
      etiquetaBloquePlural: string;
      colorAcentoHex: string;
      colorAcentoSuaveHex: string;
      colorAcentoTextoHex: string;
      bloques: BloquePlanilla[];
      periodoTexto: string;
      responsableGlobal: string;
    }
  ): void {
    const ws = workbook.addWorksheet(cfg.nombreHoja, {
      views: [{ showGridLines: false }],
      pageSetup: {
        paperSize: 9, // A4
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        margins: { left: 0.45, right: 0.45, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 }
      }
    });

    const formatoCantidad = cfg.etiquetaCantidad === 'HORAS' ? FORMATO_GENERAL : FORMATO_ENTERO;

    ws.columns = [
      { key: 'trabajador', width: 38 },
      { key: 'cantidad', width: 14 },
      { key: 'tarifa', width: 17 },
      { key: 'total', width: 20 }
    ];

    // 1. BANNER EJECUTIVO SUPERIOR
    ws.mergeCells('A1:D1');
    const titleCell = ws.getCell('A1');
    titleCell.value = cfg.tituloBanner;
    titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(1).height = 32;

    ws.mergeCells('A2:D2');
    const metaCell = ws.getCell('A2');
    const fechaEmision = this.formatearFechaDMY(obtenerFechaHoyEcuador());
    metaCell.value = `Responsable: ${cfg.responsableGlobal}   |   Período: ${cfg.periodoTexto}   |   Emitido: ${fechaEmision}`;
    metaCell.font = { name: 'Calibri', size: 9.5, italic: false, color: { argb: 'FF475569' } };
    metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let c = 1; c <= 4; c++) {
      ws.getCell(2, c).border = {
        bottom: { style: 'medium', color: { argb: cfg.colorAcentoHex } }
      };
    }
    ws.getRow(2).height = 22;

    // Espaciador inicial
    ws.getRow(3).height = 12;

    let rowIdx = 4;
    const filasTotalesBloques: number[] = [];
    let granTotalCantidad = 0;
    let granTotalMonto = 0;

    // 2. BLOQUES POR FECHA / EMBARQUE
    for (const bloque of cfg.bloques) {
      // Fila A: Fecha en mayúsculas ("DOMINGO 03-05-2026") + etiqueta derecha ("EMBARQUE #1" / "HORAS LABORALES")
      ws.mergeCells(rowIdx, 1, rowIdx, 3);
      const fechaCell = ws.getCell(rowIdx, 1);
      fechaCell.value = this.formatearFechaPlanilla(bloque.fecha);
      fechaCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
      fechaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      fechaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      fechaCell.border = {
        left: { style: 'thick', color: { argb: cfg.colorAcentoHex } },
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };
      ws.getCell(rowIdx, 2).border = { top: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
      ws.getCell(rowIdx, 3).border = { top: { style: 'thin', color: { argb: 'FFE2E8F0' } } };

      const badgeCell = ws.getCell(rowIdx, 4);
      badgeCell.value = bloque.etiquetaDerecha;
      badgeCell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: cfg.colorAcentoTextoHex } };
      badgeCell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
      badgeCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cfg.colorAcentoSuaveHex } };
      badgeCell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };
      ws.getRow(rowIdx).height = 23;
      rowIdx++;

      // Fila B: Responsable ("SR. JARAMILLO ACOSTA JEREMY") + observación opcional
      ws.mergeCells(rowIdx, 1, rowIdx, 4);
      const respCell = ws.getCell(rowIdx, 1);
      if (bloque.observaciones && bloque.observaciones.trim()) {
        respCell.value = {
          richText: [
            { text: bloque.responsable, font: { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } } },
            { text: `   •   ${bloque.observaciones.trim()}`, font: { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF64748B' } } }
          ]
        };
      } else {
        respCell.value = bloque.responsable;
        respCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } };
      }
      respCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      respCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      respCell.border = {
        left: { style: 'thick', color: { argb: cfg.colorAcentoHex } }
      };
      ws.getCell(rowIdx, 4).border = {
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };
      ws.getRow(rowIdx).height = 20;
      rowIdx++;

      // Fila C: Encabezados de la tabla del bloque
      const headers = ['TRABAJADOR', cfg.etiquetaCantidad, cfg.etiquetaTarifa, 'TOTAL'];
      const alignments: ExcelJS.Alignment['horizontal'][] = ['left', 'center', 'right', 'right'];
      headers.forEach((h, i) => {
        const cell = ws.getCell(rowIdx, i + 1);
        cell.value = h;
        cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
        cell.alignment = {
          vertical: 'middle',
          horizontal: alignments[i],
          indent: i === 0 ? 1 : 0
        };
        cell.border = {
          top: { style: 'medium', color: { argb: 'FF0F172A' } },
          bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
          left: { style: i === 0 ? 'medium' : 'thin', color: { argb: i === 0 ? 'FF0F172A' : 'FF334155' } },
          right: { style: i === 3 ? 'medium' : 'thin', color: { argb: i === 3 ? 'FF0F172A' : 'FF334155' } }
        };
      });
      ws.getRow(rowIdx).height = 22;
      rowIdx++;

      // Filas de trabajadores
      const primeraFilaDatos = rowIdx;
      let bloqueCant = 0;
      let bloqueMonto = 0;

      bloque.filas.forEach((fila, fIdx) => {
        const esPar = fIdx % 2 === 1;
        const bgHex = esPar ? 'FFF8FAFC' : 'FFFFFFFF';

        const cTrab = ws.getCell(rowIdx, 1);
        cTrab.value = fila.trabajador;
        cTrab.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cTrab.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

        const cCant = ws.getCell(rowIdx, 2);
        cCant.value = fila.cantidad;
        cCant.numFmt = formatoCantidad;
        cCant.font = { name: 'Calibri', size: 10, color: { argb: 'FF1E293B' } };
        cCant.alignment = { vertical: 'middle', horizontal: 'center' };

        const cTarifa = ws.getCell(rowIdx, 3);
        cTarifa.value = fila.tarifa;
        cTarifa.numFmt = FORMATO_CONTABLE_USD;
        cTarifa.font = { name: 'Calibri', size: 10, color: { argb: 'FF334155' } };
        cTarifa.alignment = { vertical: 'middle', horizontal: 'right' };

        const cSub = ws.getCell(rowIdx, 4);
        cSub.value = fila.usarFormula
          ? { formula: `B${rowIdx}*C${rowIdx}`, result: fila.subtotal }
          : fila.subtotal;
        cSub.numFmt = FORMATO_CONTABLE_USD;
        cSub.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cSub.alignment = { vertical: 'middle', horizontal: 'right' };

        for (let col = 1; col <= 4; col++) {
          const cell = ws.getCell(rowIdx, col);
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            left: { style: col === 1 ? 'medium' : 'thin', color: { argb: col === 1 ? 'FF1E293B' : 'FFCBD5E1' } },
            right: { style: col === 4 ? 'medium' : 'thin', color: { argb: col === 4 ? 'FF1E293B' : 'FFCBD5E1' } }
          };
        }

        bloqueCant = Number((bloqueCant + fila.cantidad).toFixed(2));
        bloqueMonto = Number((bloqueMonto + fila.subtotal).toFixed(2));
        ws.getRow(rowIdx).height = 21;
        rowIdx++;
      });

      const ultimaFilaDatos = rowIdx - 1;

      // Fila TOTAL del bloque (Fiel a la estructura de la foto, con caja destacada en columna D)
      const cTotLabel = ws.getCell(rowIdx, 1);
      cTotLabel.value = 'TOTAL';
      cTotLabel.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      cTotLabel.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      cTotLabel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      cTotLabel.border = {
        top: { style: 'medium', color: { argb: 'FF1E293B' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'medium', color: { argb: 'FF1E293B' } }
      };

      const cTotCant = ws.getCell(rowIdx, 2);
      cTotCant.value =
        ultimaFilaDatos >= primeraFilaDatos
          ? { formula: `SUM(B${primeraFilaDatos}:B${ultimaFilaDatos})`, result: bloqueCant }
          : 0;
      cTotCant.numFmt = formatoCantidad;
      cTotCant.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      cTotCant.alignment = { vertical: 'middle', horizontal: 'center' };
      cTotCant.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      cTotCant.border = {
        top: { style: 'medium', color: { argb: 'FF1E293B' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };

      const cTotVacio = ws.getCell(rowIdx, 3);
      cTotVacio.value = '';
      cTotVacio.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      cTotVacio.border = {
        top: { style: 'medium', color: { argb: 'FF1E293B' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };

      const cTotMonto = ws.getCell(rowIdx, 4);
      cTotMonto.value =
        ultimaFilaDatos >= primeraFilaDatos
          ? { formula: `SUM(D${primeraFilaDatos}:D${ultimaFilaDatos})`, result: bloqueMonto }
          : 0;
      cTotMonto.numFmt = FORMATO_CONTABLE_USD;
      cTotMonto.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
      cTotMonto.alignment = { vertical: 'middle', horizontal: 'right' };
      cTotMonto.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cfg.colorAcentoSuaveHex } };
      cTotMonto.border = {
        top: { style: 'medium', color: { argb: 'FF0F172A' } },
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
        left: { style: 'medium', color: { argb: 'FF0F172A' } },
        right: { style: 'medium', color: { argb: 'FF0F172A' } }
      };

      ws.getRow(rowIdx).height = 24;
      filasTotalesBloques.push(rowIdx);
      granTotalCantidad = Number((granTotalCantidad + bloqueCant).toFixed(2));
      granTotalMonto = Number((granTotalMonto + bloqueMonto).toFixed(2));
      rowIdx++;

      // Espacio limpio entre bloques
      ws.getRow(rowIdx).height = 14;
      rowIdx++;
    }

    // 3. GRAN TOTAL DEL PERÍODO AL FINAL DE LA HOJA
    if (filasTotalesBloques.length > 0) {
      ws.mergeCells(rowIdx, 1, rowIdx, 4);
      const resHeader = ws.getCell(rowIdx, 1);
      resHeader.value = 'RESUMEN CONSOLIDADO DEL PERÍODO';
      resHeader.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      resHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      resHeader.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      ws.getRow(rowIdx).height = 23;
      rowIdx++;

      const etiquetaConteo =
        cfg.bloques.length === 1
          ? `1 ${cfg.etiquetaBloqueSingular}`
          : `${cfg.bloques.length} ${cfg.etiquetaBloquePlural}`;

      const gLabel = ws.getCell(rowIdx, 1);
      gLabel.value = `TOTAL GENERAL (${etiquetaConteo})`;
      gLabel.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      gLabel.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      gLabel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      gLabel.border = {
        left: { style: 'medium', color: { argb: 'FF0F172A' } },
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } }
      };

      const gCant = ws.getCell(rowIdx, 2);
      gCant.value = {
        formula: filasTotalesBloques.map(r => `B${r}`).join('+'),
        result: granTotalCantidad
      };
      gCant.numFmt = formatoCantidad;
      gCant.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      gCant.alignment = { vertical: 'middle', horizontal: 'center' };
      gCant.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      gCant.border = {
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } }
      };

      const gVacio = ws.getCell(rowIdx, 3);
      gVacio.value = '';
      gVacio.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      gVacio.border = {
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } }
      };

      const gMonto = ws.getCell(rowIdx, 4);
      gMonto.value = {
        formula: filasTotalesBloques.map(r => `D${r}`).join('+'),
        result: granTotalMonto
      };
      gMonto.numFmt = FORMATO_CONTABLE_USD;
      gMonto.font = { name: 'Calibri', size: 11.5, bold: true, color: { argb: 'FF065F46' } };
      gMonto.alignment = { vertical: 'middle', horizontal: 'right' };
      gMonto.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
      gMonto.border = {
        top: { style: 'thin', color: { argb: 'FF065F46' } },
        left: { style: 'medium', color: { argb: 'FF065F46' } },
        right: { style: 'medium', color: { argb: 'FF065F46' } },
        bottom: { style: 'double', color: { argb: 'FF065F46' } }
      };

      ws.getRow(rowIdx).height = 27;
    }
  }

  // =========================================================================
  // HOJA AUXILIAR: BAJADA DE CARROS (Cuando se exporta desde Reportes)
  // =========================================================================
  private construirHojaDescargas(
    workbook: ExcelJS.Workbook,
    descargas: DescargaMadera[],
    periodoTexto: string,
    responsableGlobal: string
  ): void {
    const ws = workbook.addWorksheet('Bajada de Carros', {
      views: [{ showGridLines: false }],
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 }
      }
    });

    ws.columns = [
      { key: 'fecha', width: 22 },
      { key: 'trabajador', width: 26 },
      { key: 'companeros', width: 26 },
      { key: 'carros', width: 10 },
      { key: 'filas', width: 10 },
      { key: 'monto', width: 17 },
      { key: 'estado', width: 14 }
    ];

    ws.mergeCells('A1:G1');
    const title = ws.getCell('A1');
    title.value = 'BOYACONTROL  •  PLANILLA DE BAJADA DE CARROS DE MADERA';
    title.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(1).height = 32;

    ws.mergeCells('A2:G2');
    const meta = ws.getCell('A2');
    meta.value = `Responsable: ${responsableGlobal}   |   Período: ${periodoTexto}   |   Emitido: ${this.formatearFechaDMY(obtenerFechaHoyEcuador())}`;
    meta.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF475569' } };
    meta.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    meta.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let c = 1; c <= 7; c++) {
      ws.getCell(2, c).border = { bottom: { style: 'medium', color: { argb: 'FFB45309' } } };
    }
    ws.getRow(2).height = 22;
    ws.getRow(3).height = 10;

    const headers = ['FECHA', 'TRABAJADOR', 'COMPAÑEROS', 'CARROS', 'FILAS', 'MONTO IND.', 'ESTADO'];
    const aligns: ExcelJS.Alignment['horizontal'][] = ['left', 'left', 'left', 'center', 'center', 'right', 'center'];
    headers.forEach((h, i) => {
      const c = ws.getCell(4, i + 1);
      c.value = h;
      c.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      c.alignment = { vertical: 'middle', horizontal: aligns[i], indent: i < 3 ? 1 : 0 };
      c.border = {
        top: { style: 'medium', color: { argb: 'FF0F172A' } },
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } }
      };
    });
    ws.getRow(4).height = 23;

    const ordenadas = [...descargas].sort((a, b) => a.fecha.localeCompare(b.fecha));
    let r = 5;
    let totalMonto = 0;

    ordenadas.forEach(d => {
      (d.trabajadores || []).forEach(t => {
        const otros = (d.trabajadores || [])
          .filter(o => o.trabajador_id !== t.trabajador_id)
          .map(o => this.resolverNombreTrabajador(o.trabajador_id, o.trabajador_nombre));
        const bg = (r - 5) % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
        const montoInd = Number(t.monto_individual || 0);
        totalMonto = Number((totalMonto + montoInd).toFixed(2));

        const vals = [
          this.formatearFechaPlanilla(d.fecha),
          this.resolverNombreTrabajador(t.trabajador_id, t.trabajador_nombre),
          otros.length > 0 ? otros.join(', ') : 'SOLO',
          Number(d.cantidad_carros || 1),
          Number(d.filas_por_carro || 3),
          montoInd,
          t.pagado ? 'COBRADO' : 'POR COBRAR'
        ];

        vals.forEach((v, idx) => {
          const cell = ws.getCell(r, idx + 1);
          cell.value = v;
          cell.font = {
            name: 'Calibri',
            size: 10,
            bold: idx === 1 || idx === 5,
            color: { argb: idx === 6 ? (t.pagado ? 'FF047857' : 'FFB45309') : 'FF0F172A' }
          };
          cell.alignment = { vertical: 'middle', horizontal: aligns[idx], indent: idx < 3 ? 1 : 0 };
          if (idx === 5) cell.numFmt = FORMATO_CONTABLE_USD;
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
          cell.border = {
            bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            left: { style: idx === 0 ? 'medium' : 'thin', color: { argb: idx === 0 ? 'FF1E293B' : 'FFCBD5E1' } },
            right: { style: idx === 6 ? 'medium' : 'thin', color: { argb: idx === 6 ? 'FF1E293B' : 'FFCBD5E1' } }
          };
        });
        ws.getRow(r).height = 21;
        r++;
      });
    });

    if (r > 5) {
      ws.mergeCells(r, 1, r, 5);
      const lbl = ws.getCell(r, 1);
      lbl.value = `TOTAL BAJADA DE CARROS (${r - 5} registros)`;
      lbl.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      lbl.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      lbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

      const sumCell = ws.getCell(r, 6);
      sumCell.value = { formula: `SUM(F5:F${r - 1})`, result: totalMonto };
      sumCell.numFmt = FORMATO_CONTABLE_USD;
      sumCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF065F46' } };
      sumCell.alignment = { vertical: 'middle', horizontal: 'right' };
      sumCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };

      const endCell = ws.getCell(r, 7);
      endCell.value = '';
      endCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

      for (let col = 1; col <= 7; col++) {
        ws.getCell(r, col).border = {
          top: { style: 'medium', color: { argb: 'FF0F172A' } },
          bottom: { style: col === 6 ? 'double' : 'medium', color: { argb: col === 6 ? 'FF065F46' : 'FF0F172A' } },
          left: { style: col === 1 || col === 6 ? 'medium' : 'thin', color: { argb: 'FF0F172A' } },
          right: { style: col === 7 || col === 6 ? 'medium' : 'thin', color: { argb: 'FF0F172A' } }
        };
      }
      ws.getRow(r).height = 25;
    }
  }

  // =========================================================================
  // HOJA SECUNDARIA: RESUMEN CONSOLIDADO POR TRABAJADOR
  // =========================================================================
  private construirHojaResumenPersonal(
    workbook: ExcelJS.Workbook,
    resumenes: ResumenPersonalExcel[],
    titulo: string,
    etiquetaCantidad: string,
    periodoTexto: string,
    colorAcentoHex: string
  ): void {
    const ws = workbook.addWorksheet('Resumen Personal', {
      views: [{ showGridLines: false }],
      pageSetup: {
        paperSize: 9,
        orientation: 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        horizontalCentered: true,
        margins: { left: 0.45, right: 0.45, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 }
      }
    });

    const formatoCantidad = etiquetaCantidad === 'HORAS' ? FORMATO_GENERAL : FORMATO_ENTERO;

    ws.columns = [
      { key: 'trabajador', width: 34 },
      { key: 'cantidad', width: 14 },
      { key: 'pagado', width: 17 },
      { key: 'pendiente', width: 17 },
      { key: 'total', width: 19 }
    ];

    ws.mergeCells('A1:E1');
    const title = ws.getCell('A1');
    title.value = titulo;
    title.font = { name: 'Calibri', size: 12.5, bold: true, color: { argb: 'FFFFFFFF' } };
    title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    title.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(1).height = 30;

    ws.mergeCells('A2:E2');
    const meta = ws.getCell('A2');
    meta.value = `Período: ${periodoTexto}   |   Emitido: ${this.formatearFechaDMY(obtenerFechaHoyEcuador())}   |   Trabajadores: ${resumenes.length}`;
    meta.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF475569' } };
    meta.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    meta.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let c = 1; c <= 5; c++) {
      ws.getCell(2, c).border = { bottom: { style: 'medium', color: { argb: colorAcentoHex } } };
    }
    ws.getRow(2).height = 21;
    ws.getRow(3).height = 10;

    const headers = ['TRABAJADOR', etiquetaCantidad, 'PAGADO', 'PENDIENTE', 'TOTAL'];
    const aligns: ExcelJS.Alignment['horizontal'][] = ['left', 'center', 'right', 'right', 'right'];
    headers.forEach((h, i) => {
      const cell = ws.getCell(4, i + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      cell.alignment = { vertical: 'middle', horizontal: aligns[i], indent: i === 0 ? 1 : 0 };
      cell.border = {
        top: { style: 'medium', color: { argb: 'FF0F172A' } },
        bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
        left: { style: i === 0 ? 'medium' : 'thin', color: { argb: i === 0 ? 'FF0F172A' : 'FF334155' } },
        right: { style: i === 4 ? 'medium' : 'thin', color: { argb: i === 4 ? 'FF0F172A' : 'FF334155' } }
      };
    });
    ws.getRow(4).height = 23;

    let r = 5;
    let sumCant = 0;
    let sumPag = 0;
    let sumPend = 0;
    let sumTot = 0;

    resumenes.forEach((item, idx) => {
      const bg = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

      const cNom = ws.getCell(r, 1);
      cNom.value = item.trabajador;
      cNom.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      cNom.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

      const cCant = ws.getCell(r, 2);
      cCant.value = item.cantidad;
      cCant.numFmt = formatoCantidad;
      cCant.font = { name: 'Calibri', size: 10, color: { argb: 'FF1E293B' } };
      cCant.alignment = { vertical: 'middle', horizontal: 'center' };

      const cPag = ws.getCell(r, 3);
      cPag.value = item.pagado;
      cPag.numFmt = FORMATO_CONTABLE_USD;
      cPag.font = { name: 'Calibri', size: 10, color: { argb: 'FF047857' } };
      cPag.alignment = { vertical: 'middle', horizontal: 'right' };

      const cPend = ws.getCell(r, 4);
      cPend.value = item.pendiente;
      cPend.numFmt = FORMATO_CONTABLE_USD;
      cPend.font = { name: 'Calibri', size: 10, color: { argb: item.pendiente > 0 ? 'FFB45309' : 'FF64748B' } };
      cPend.alignment = { vertical: 'middle', horizontal: 'right' };

      const cTot = ws.getCell(r, 5);
      cTot.value = { formula: `C${r}+D${r}`, result: item.total };
      cTot.numFmt = FORMATO_CONTABLE_USD;
      cTot.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      cTot.alignment = { vertical: 'middle', horizontal: 'right' };

      for (let col = 1; col <= 5; col++) {
        const cell = ws.getCell(r, col);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.border = {
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: col === 1 ? 'medium' : 'thin', color: { argb: col === 1 ? 'FF1E293B' : 'FFCBD5E1' } },
          right: { style: col === 5 ? 'medium' : 'thin', color: { argb: col === 5 ? 'FF1E293B' : 'FFCBD5E1' } }
        };
      }

      sumCant = Number((sumCant + item.cantidad).toFixed(2));
      sumPag = Number((sumPag + item.pagado).toFixed(2));
      sumPend = Number((sumPend + item.pendiente).toFixed(2));
      sumTot = Number((sumTot + item.total).toFixed(2));
      ws.getRow(r).height = 21;
      r++;
    });

    if (resumenes.length > 0) {
      const last = r - 1;
      ws.getCell(r, 1).value = 'TOTAL GENERAL';
      ws.getCell(r, 1).font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      ws.getCell(r, 1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

      ws.getCell(r, 2).value = { formula: `SUM(B5:B${last})`, result: sumCant };
      ws.getCell(r, 2).numFmt = formatoCantidad;
      ws.getCell(r, 2).font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      ws.getCell(r, 2).alignment = { vertical: 'middle', horizontal: 'center' };

      ws.getCell(r, 3).value = { formula: `SUM(C5:C${last})`, result: sumPag };
      ws.getCell(r, 3).numFmt = FORMATO_CONTABLE_USD;
      ws.getCell(r, 3).font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF047857' } };
      ws.getCell(r, 3).alignment = { vertical: 'middle', horizontal: 'right' };

      ws.getCell(r, 4).value = { formula: `SUM(D5:D${last})`, result: sumPend };
      ws.getCell(r, 4).numFmt = FORMATO_CONTABLE_USD;
      ws.getCell(r, 4).font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFB45309' } };
      ws.getCell(r, 4).alignment = { vertical: 'middle', horizontal: 'right' };

      ws.getCell(r, 5).value = { formula: `SUM(E5:E${last})`, result: sumTot };
      ws.getCell(r, 5).numFmt = FORMATO_CONTABLE_USD;
      ws.getCell(r, 5).font = { name: 'Calibri', size: 11.5, bold: true, color: { argb: 'FF065F46' } };
      ws.getCell(r, 5).alignment = { vertical: 'middle', horizontal: 'right' };

      for (let col = 1; col <= 5; col++) {
        const cell = ws.getCell(r, col);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: col === 5 ? 'FFECFDF5' : 'FFF1F5F9' } };
        cell.border = {
          top: { style: 'medium', color: { argb: 'FF0F172A' } },
          bottom: { style: col === 5 ? 'double' : 'medium', color: { argb: col === 5 ? 'FF065F46' : 'FF0F172A' } },
          left: { style: col === 1 || col === 5 ? 'medium' : 'thin', color: { argb: col === 5 ? 'FF065F46' : 'FF0F172A' } },
          right: { style: col === 5 ? 'medium' : 'thin', color: { argb: col === 5 ? 'FF065F46' : 'FF0F172A' } }
        };
      }
      ws.getRow(r).height = 26;
    }
  }

  private construirResumenDesdeBloques(bloques: BloquePlanilla[]): ResumenPersonalExcel[] {
    const mapa = new Map<string, ResumenPersonalExcel>();
    for (const b of bloques) {
      for (const f of b.filas) {
        const actual = mapa.get(f.trabajador) || {
          trabajador: f.trabajador,
          cantidad: 0,
          pagado: 0,
          pendiente: 0,
          total: 0
        };
        actual.cantidad = Number((actual.cantidad + f.cantidad).toFixed(2));
        actual.pagado = Number((actual.pagado + (f.pagado ? f.subtotal : 0)).toFixed(2));
        actual.pendiente = Number((actual.pendiente + (f.pagado ? 0 : f.subtotal)).toFixed(2));
        actual.total = Number((actual.pagado + actual.pendiente).toFixed(2));
        mapa.set(f.trabajador, actual);
      }
    }
    return Array.from(mapa.values()).sort((a, b) => b.total - a.total);
  }

  private inferirPeriodoTexto(fechas: string[]): string {
    const limpias = fechas.filter(Boolean).sort();
    if (limpias.length === 0) return 'Todo el historial';
    const primera = this.formatearFechaDMY(limpias[0]);
    const ultima = this.formatearFechaDMY(limpias[limpias.length - 1]);
    return primera === ultima ? primera : `${primera} al ${ultima}`;
  }

  private async descargarOCompartirWorkbook(
    workbook: ExcelJS.Workbook,
    nombreArchivo: string,
    tituloCompartir: string
  ): Promise<'shared' | 'downloaded'> {
    const buffer = await workbook.xlsx.writeBuffer();
    const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const blob = new Blob([buffer], { type: mime });

    // En móvil, ofrecer compartir directo (WhatsApp / Archivos / Excel) si el navegador lo soporta
    const esMovil =
      typeof navigator !== 'undefined' &&
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

    if (esMovil && 'canShare' in navigator && typeof (navigator as any).canShare === 'function') {
      try {
        const file = new File([blob], nombreArchivo, { type: mime });
        if ((navigator as any).canShare({ files: [file] })) {
          await navigator.share({
            title: tituloCompartir,
            text: `${tituloCompartir} (${nombreArchivo})`,
            files: [file]
          });
          return 'shared';
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          return 'shared';
        }
        // Si falla el share nativo, continuar con descarga directa
      }
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = nombreArchivo;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'downloaded';
  }
}
