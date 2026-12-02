import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { DataService } from '../../core/services/data.service';
import { AuthService } from '../../core/services/auth.service';
import { FeedbackService } from '../../core/services/feedback.service';
import { ExcelExportService } from '../../core/services/excel-export.service';
import { DescargaMadera, EmbarqueTrailer } from '../../core/models/boya.models';
import {
  obtenerFechaHoyEcuador,
  restarDiasFechaEcuador,
  obtenerInicioMesEcuador,
  obtenerDiaSemanaEcuador
} from '../../core/utils/fecha.utils';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface FaenaAuditoria {
  numero: string;
  trabajador: string;
  trabajadorId: string;
  fecha: string;
  diaSemana: string;
  tipo: 'DESCARGA' | 'EMBARQUE' | 'HORAS';
  detalle: string;
  companeros?: string;
  observaciones?: string;
  monto: number;
  pagado: boolean;
  montoPagado: number;
  montoPendiente: number;
  estado: 'Por Liquidar' | 'Pagado' | 'Cobrado' | 'Por Cobrar';
  operacionId: string;
}

export interface GrupoEmbarqueReporte {
  operacionId: string;
  numeroEmbarque: string;
  fecha: string;
  diaSemana: string;
  cantidad_trailers: number;
  total_pago: number;
  observaciones?: string;
  turnos: FaenaAuditoria[];
  todosPagados: boolean;
  totalPendiente: number;
  totalPagado: number;
}

export interface ResumenTrabajador {
  id: string;
  nombre: string;
  total_ganado: number;
  total_pagado: number;
  total_pendiente: number;
  cantidad_faenas: number;
}

@Component({
  selector: 'app-reportes',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './reportes.component.html',
  styleUrl: './reportes.component.css'
})
export class ReportesComponent {
  dataService = inject(DataService);
  authService = inject(AuthService);
  feedbackService = inject(FeedbackService);
  excelExportService = inject(ExcelExportService);
  route = inject(ActivatedRoute);

  guardando = signal<boolean>(false);
  get fechaHoy(): string {
    return obtenerFechaHoyEcuador();
  }

  // FILTROS REACTIVOS COMO SIGNALS
  terminoBusqueda = signal<string>('');
  trabajadorSeleccionado = signal<string>('');
  fechaDesde = signal<string>('');
  fechaHasta = signal<string>('');
  filtroPeriodo = signal<'hoy' | '7dias' | 'mes' | 'semana_abril' | 'todo'>('todo');
  filtroEstado = signal<'todos' | 'abiertos' | 'cerrados'>('todos');

  // Control de operaciones seleccionadas (Múltiple / Individual / Todas)
  dropdownOperacionesAbierto = signal<boolean>(false);
  operacionesSeleccionadas = signal<('DESCARGA' | 'EMBARQUE' | 'HORAS')[]>(['DESCARGA', 'EMBARQUE', 'HORAS']);
  private longPressTimer: any = null;
  private seEjecutoLongPress = false;

  filtroTipoOperacion = computed<'TODOS' | 'DESCARGA' | 'EMBARQUE' | 'HORAS' | 'MULTIPLE'>(() => {
    const ops = this.operacionesSeleccionadas();
    if (ops.length === 3 || ops.length === 0) return 'TODOS';
    if (ops.length === 1) return ops[0];
    return 'MULTIPLE';
  });

  textoOperacionesSeleccionadas = computed<string>(() => {
    const ops = this.operacionesSeleccionadas();
    if (ops.length === 3) return 'Todas las operaciones';
    if (ops.length === 0) return 'Ninguna operación';
    if (ops.length === 1) {
      if (ops[0] === 'DESCARGA') return '🪵 Bajada de Carros';
      if (ops[0] === 'EMBARQUE') return '🚛 Embarque Tráilers';
      return '⏱️ Horas Trabajadas';
    }
    const nombres: Record<string, string> = {
      'DESCARGA': '🪵 Carros',
      'EMBARQUE': '🚛 Embarques',
      'HORAS': '⏱️ Horas'
    };
    return ops.map(o => nombres[o] || o).join(' + ') + ' (2)';
  });

  // Notificación flotante
  mensajeExito = signal<string>('');

  constructor() {
    // Si se navega desde el directorio de cuadrilla con ?empleado=Marco o ?tipo=DESCARGA
    this.route.queryParams.subscribe(params => {
      if (params['empleado']) {
        this.trabajadorSeleccionado.set(params['empleado']);
        // Limpiar filtros para mostrar inmediatamente todas las faenas de su nombre
        this.fechaDesde.set('');
        this.fechaHasta.set('');
        this.filtroPeriodo.set('todo');
        this.terminoBusqueda.set('');
        this.filtroEstado.set('todos');
      }
      if (params['tipo']) {
        const t = String(params['tipo']).toUpperCase();
        if (t === 'DESCARGA' || t === 'EMBARQUE' || t === 'HORAS') {
          this.operacionesSeleccionadas.set([t as 'DESCARGA' | 'EMBARQUE' | 'HORAS']);
        } else if (t === 'TODOS') {
          this.operacionesSeleccionadas.set(['DESCARGA', 'EMBARQUE', 'HORAS']);
        }
      }
    });
  }

  toggleDropdownOperaciones() {
    this.dropdownOperacionesAbierto.update(v => !v);
  }

  cerrarDropdownOperaciones() {
    this.dropdownOperacionesAbierto.set(false);
  }

  estaOperacionSeleccionada(op: 'DESCARGA' | 'EMBARQUE' | 'HORAS'): boolean {
    return this.operacionesSeleccionadas().includes(op);
  }

  toggleOperacion(op: 'DESCARGA' | 'EMBARQUE' | 'HORAS') {
    const actuales = this.operacionesSeleccionadas();
    if (actuales.includes(op)) {
      const nuevas = actuales.filter(o => o !== op);
      // Si desmarca todas, volvemos a marcar todas para que no quede vacía
      this.operacionesSeleccionadas.set(nuevas.length === 0 ? ['DESCARGA', 'EMBARQUE', 'HORAS'] : nuevas);
    } else {
      this.operacionesSeleccionadas.set([...actuales, op]);
    }
  }

  seleccionarSoloOperacion(op: 'DESCARGA' | 'EMBARQUE' | 'HORAS') {
    this.operacionesSeleccionadas.set([op]);
    this.dropdownOperacionesAbierto.set(false);
  }

  seleccionarTodasOperaciones() {
    this.operacionesSeleccionadas.set(['DESCARGA', 'EMBARQUE', 'HORAS']);
  }

  iniciarLongPress(op: 'DESCARGA' | 'EMBARQUE' | 'HORAS') {
    this.seEjecutoLongPress = false;
    this.longPressTimer = setTimeout(() => {
      this.seEjecutoLongPress = true;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try { navigator.vibrate(50); } catch (_) {}
      }
      this.toggleOperacion(op);
      const nombres: Record<string, string> = {
        'DESCARGA': 'Bajada de Carros',
        'EMBARQUE': 'Embarque Tráilers',
        'HORAS': 'Horas Trabajadas'
      };
      this.mostrarNotificacion(`Selección combinada: ${nombres[op] || op}`);
    }, 450);
  }

  cancelarLongPress() {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  onItemClick(op: 'DESCARGA' | 'EMBARQUE' | 'HORAS', event: MouseEvent | TouchEvent) {
    if (this.seEjecutoLongPress) {
      this.seEjecutoLongPress = false;
      event.preventDefault();
      return;
    }
    this.toggleOperacion(op);
  }

  onFechaDesdeChange(val: string) {
    this.fechaDesde.set(val);
    if (val) this.filtroPeriodo.set('todo');
  }

  onFechaHastaChange(val: string) {
    this.fechaHasta.set(val);
    if (val) this.filtroPeriodo.set('todo');
  }

  obtenerDiaSemana(fechaStr: string): string {
    return obtenerDiaSemanaEcuador(fechaStr);
  }

  cambiarPeriodo(periodo: 'hoy' | '7dias' | 'mes' | 'semana_abril' | 'todo') {
    this.filtroPeriodo.set(periodo);
    const hoy = obtenerFechaHoyEcuador();

    if (periodo === 'hoy') {
      this.fechaDesde.set(hoy);
      this.fechaHasta.set(hoy);
    } else if (periodo === '7dias') {
      this.fechaDesde.set(restarDiasFechaEcuador(7, hoy));
      this.fechaHasta.set(hoy);
    } else if (periodo === 'semana_abril') {
      this.fechaDesde.set('2026-04-20');
      this.fechaHasta.set('2026-04-26');
    } else if (periodo === 'mes') {
      this.fechaDesde.set(obtenerInicioMesEcuador(hoy));
      this.fechaHasta.set(hoy);
    } else {
      this.fechaDesde.set('');
      this.fechaHasta.set('');
    }
  }

  limpiarTodosFiltros() {
    this.terminoBusqueda.set('');
    this.trabajadorSeleccionado.set('');
    this.fechaDesde.set('');
    this.fechaHasta.set('');
    this.filtroPeriodo.set('todo');
    this.filtroEstado.set('todos');
    this.operacionesSeleccionadas.set(['DESCARGA', 'EMBARQUE', 'HORAS']);
    this.mostrarNotificacion('Filtros restablecidos');
  }

  // Mapeamos las faenas reales del patio (Descargas de Madera y Embarques de Tráilers)
  turnosFiltrados = computed<FaenaAuditoria[]>(() => {
    const descargas = this.dataService.misDescargas();
    const embarques = this.dataService.misEmbarques();
    const lista: FaenaAuditoria[] = [];

    const esAdmin = this.authService.esAdmin();

    // 1. Transformamos faenas de descarga de madera
    descargas.forEach((d, dIdx) => {
      const cantPers = Math.max(d.trabajadores.length, 1);
      const esperadoIgual = Number((d.total_pago / cantPers).toFixed(2));
      const esPersonalizado =
        d.trabajadores.length > 1 &&
        d.trabajadores.some(w => Math.abs(Number(w.monto_individual || 0) - esperadoIgual) > 0.05);
      const textoFilas = d.filas_por_carro === 1 ? '1 fila' : `${d.filas_por_carro} filas`;

      d.trabajadores.forEach((t, tIdx) => {
        const numRegistro = '#' + (dIdx * 10 + tIdx + 1);

        // Identificar los compañeros de esta bajada de madera
        const otros = (d.trabajadores || [])
          .filter(otro => otro.trabajador_id !== t.trabajador_id && (otro.trabajador_nombre || '').trim().toLowerCase() !== (t.trabajador_nombre || '').trim().toLowerCase())
          .map(otro => otro.trabajador_nombre || 'Trabajador');

        const companerosStr = otros.length > 0 ? otros.join(', ') : 'Solo';

        const diaSemana = this.obtenerDiaSemana(d.fecha);

        lista.push({
          numero: numRegistro,
          trabajador: t.trabajador_nombre || 'Trabajador',
          trabajadorId: t.trabajador_id,
          fecha: d.fecha,
          diaSemana,
          tipo: 'DESCARGA',
          detalle: esPersonalizado
            ? `${d.cantidad_carros} Carro(s) • ${textoFilas} ($${d.total_pago.toFixed(2)} total • Reparto personalizado)`
            : `${d.cantidad_carros} Carro(s) • ${textoFilas} ($${d.total_pago.toFixed(2)} total ÷ ${cantPers} pers.)`,
          companeros: companerosStr,
          observaciones: d.observaciones,
          monto: t.monto_individual,
          pagado: !!t.pagado,
          montoPagado: t.pagado ? t.monto_individual : 0,
          montoPendiente: t.pagado ? 0 : t.monto_individual,
          estado: t.pagado ? 'Cobrado' : 'Por Cobrar',
          operacionId: d.id
        });
      });
    });

    // 2. Transformamos faenas de embarque de tráilers
    embarques.forEach((e, eIdx) => {
      e.trabajadores.forEach((t, tIdx) => {
        const numRegistro = '#' + (100 + eIdx * 10 + tIdx);
        const estaPagado = !!t.pagado;

        const otrosEmb = (e.trabajadores || [])
          .filter(otro => otro.trabajador_id !== t.trabajador_id && (otro.trabajador_nombre || '').trim().toLowerCase() !== (t.trabajador_nombre || '').trim().toLowerCase())
          .map(otro => otro.trabajador_nombre || 'Trabajador');

        const companerosEmb = otrosEmb.length > 0 ? otrosEmb.join(', ') : 'Solo';
        const diaSemanaEmb = this.obtenerDiaSemana(e.fecha);

        lista.push({
          numero: numRegistro,
          trabajador: t.trabajador_nombre || 'Trabajador',
          trabajadorId: t.trabajador_id,
          fecha: e.fecha,
          diaSemana: diaSemanaEmb,
          tipo: 'EMBARQUE',
          detalle: `${e.cantidad_trailers} Tráiler(s) de Bloques ($7.00/pers)`,
          companeros: companerosEmb,
          observaciones: e.observaciones,
          monto: t.monto_individual,
          pagado: estaPagado,
          montoPagado: estaPagado ? t.monto_individual : 0,
          montoPendiente: estaPagado ? 0 : t.monto_individual,
          estado: estaPagado ? 'Pagado' : 'Por Liquidar',
          operacionId: e.id
        });
      });
    });

    // 3. Transformamos registros de horas trabajadas
    const horas = this.dataService.misHorasTrabajadas();
    horas.forEach((h, hIdx) => {
      const numRegistro = '#' + (200 + hIdx + 1);
      const estaPagado = !!h.pagado;
      const diaSemanaHoras = this.obtenerDiaSemana(h.fecha);

      lista.push({
        numero: numRegistro,
        trabajador: h.trabajador_nombre || 'Trabajador',
        trabajadorId: h.trabajador_id,
        fecha: h.fecha,
        diaSemana: diaSemanaHoras,
        tipo: 'HORAS',
        detalle: `${h.horas} hr(s) ${h.actividad ? '(' + h.actividad + ')' : 'Jornal'} @ $${h.tarifa_por_hora.toFixed(2)}/h`,
        companeros: 'N/A',
        observaciones: h.observaciones,
        monto: h.total_pago,
        pagado: estaPagado,
        montoPagado: estaPagado ? h.total_pago : 0,
        montoPendiente: estaPagado ? 0 : h.total_pago,
        estado: estaPagado ? (esAdmin ? 'Pagado' : 'Cobrado') : (esAdmin ? 'Por Liquidar' : 'Por Cobrar'),
        operacionId: h.id
      });
    });

    const texto = this.terminoBusqueda().trim().toLowerCase();
    const emp = this.trabajadorSeleccionado();
    const estado = this.filtroEstado();
    const tipoOp = this.filtroTipoOperacion();
    const desde = this.fechaDesde();
    const hasta = this.fechaHasta();

    // Aplicar filtros reactivos
    const esUsuario = this.authService.esUsuario();

    return lista.filter(item => {
      // Si es rol USUARIO: SOLO mostrar faenas donde este usuario participó
      if (esUsuario) {
        if (!this.authService.esMiTrabajador({ trabajador_id: item.trabajadorId, trabajador_nombre: item.trabajador })) {
          return false;
        }
      }


      // Filtro por tipo de operación (DESCARGA vs EMBARQUE vs HORAS - Múltiple o Individual)
      const ops = this.operacionesSeleccionadas();
      if (ops.length > 0 && ops.length < 3 && !ops.includes(item.tipo)) return false;

      const fechaItem = item.fecha;

      // Filtro por rango de fechas (Desde - Hasta)
      if (desde && fechaItem < desde) return false;
      if (hasta && fechaItem > hasta) return false;

      // Búsqueda en vivo por texto (Trabajador, compañeros, número de faena, detalle, notas)
      if (texto) {
        const matchTrabajador = item.trabajador.toLowerCase().includes(texto);
        const matchCompaneros = item.companeros ? item.companeros.toLowerCase().includes(texto) : false;
        const matchNumero = item.numero.toLowerCase().includes(texto);
        const matchDetalle = item.detalle.toLowerCase().includes(texto);
        const matchObs = item.observaciones ? item.observaciones.toLowerCase().includes(texto) : false;
        if (!matchTrabajador && !matchCompaneros && !matchNumero && !matchDetalle && !matchObs) return false;
      }

      // Empleado dropdown / query param (búsqueda normalizada insensible a mayúsculas, tildes o coincidencia por ID)
      if (emp) {
        const normEmp = emp.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        const normTrab = (item.trabajador || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        const matchId = item.trabajadorId === emp;
        const matchNombre = normTrab === normEmp || normTrab.includes(normEmp) || normEmp.includes(normTrab);
        if (!matchId && !matchNombre) return false;
      }

      // Estado
      if (estado === 'abiertos' && item.pagado) return false;
      if (estado === 'cerrados' && !item.pagado) return false;

      return true;
    });
  });

  turnosPendientesCount = computed(() => {
    return this.turnosFiltrados().filter(t => !t.pagado).length;
  });

  totalRecaudacion = computed(() => {
    return this.turnosFiltrados().reduce((sum, t) => sum + t.monto, 0);
  });

  totalDiferencia = computed(() => {
    return this.turnosFiltrados().reduce((sum, t) => sum + t.montoPendiente, 0);
  });

  totalPagadoCalculado = computed(() => {
    return this.turnosFiltrados().reduce((sum, t) => sum + t.montoPagado, 0);
  });

  resumenTrabajadores = computed<ResumenTrabajador[]>(() => {
    const mapa = new Map<string, ResumenTrabajador>();

    for (const t of this.turnosFiltrados()) {
      if (!mapa.has(t.trabajadorId)) {
        mapa.set(t.trabajadorId, {
          id: t.trabajadorId,
          nombre: t.trabajador,
          total_ganado: 0,
          total_pagado: 0,
          total_pendiente: 0,
          cantidad_faenas: 0
        });
      }

      const item = mapa.get(t.trabajadorId)!;
      item.total_ganado += t.monto;
      item.cantidad_faenas += 1;
      if (t.pagado) {
        item.total_pagado += t.monto;
      } else {
        item.total_pendiente += t.monto;
      }
    }

    return Array.from(mapa.values()).sort((a, b) => b.total_pendiente - a.total_pendiente);
  });

  embarquesAgrupados = computed<GrupoEmbarqueReporte[]>(() => {
    const turnos = this.turnosFiltrados().filter(t => t.tipo === 'EMBARQUE');
    const embarquesRaw = this.dataService.misEmbarques();
    const mapaRaw = new Map(embarquesRaw.map((e, idx) => [e.id, { e, index: idx + 1 }]));

    const gruposMap = new Map<string, GrupoEmbarqueReporte>();

    for (const t of turnos) {
      if (!gruposMap.has(t.operacionId)) {
        const info = mapaRaw.get(t.operacionId);
        gruposMap.set(t.operacionId, {
          operacionId: t.operacionId,
          numeroEmbarque: '#' + (info ? info.index : (gruposMap.size + 1)),
          fecha: t.fecha,
          diaSemana: t.diaSemana,
          cantidad_trailers: info?.e.cantidad_trailers || 1,
          total_pago: info?.e.total_pago || (t.monto * 4),
          observaciones: t.observaciones || info?.e.observaciones,
          turnos: [],
          todosPagados: false,
          totalPendiente: 0,
          totalPagado: 0
        });
      }
      gruposMap.get(t.operacionId)!.turnos.push(t);
    }

    const lista = Array.from(gruposMap.values());
    for (const g of lista) {
      g.todosPagados = g.turnos.length > 0 && g.turnos.every(item => item.pagado);
      g.totalPendiente = g.turnos.reduce((acc, item) => acc + item.montoPendiente, 0);
      g.totalPagado = g.turnos.reduce((acc, item) => acc + item.montoPagado, 0);
    }

    return lista;
  });

  esModoAgrupadoEmbarques = computed(() => {
    return this.filtroTipoOperacion() === 'EMBARQUE' && !this.trabajadorSeleccionado();
  });

  async pagarEmbarqueCompleto(grupo: GrupoEmbarqueReporte) {
    if (this.guardando()) return;
    this.guardando.set(true);
    this.feedbackService.iniciarCarga(`Liquidando cuadrilla de Embarque ${grupo.numeroEmbarque}...`);
    try {
      await this.dataService.marcarOperacionCompletaPagada('EMBARQUE', grupo.operacionId);
      this.feedbackService.finalizarExito(`Cuadrilla de Embarque ${grupo.numeroEmbarque} liquidada con éxito`);
      this.mostrarNotificacion(`Embarque ${grupo.numeroEmbarque} marcado como liquidado`);
    } catch (err) {
      this.feedbackService.finalizarError('Error al liquidar cuadrilla de embarque');
    } finally {
      this.guardando.set(false);
    }
  }

  async togglePago(t: FaenaAuditoria) {
    if (this.guardando()) return;
    this.guardando.set(true);
    const nuevoEstado = !t.pagado;
    const esDescarga = t.tipo === 'DESCARGA';
    const esHoras = t.tipo === 'HORAS';
    const esAdmin = this.authService.esAdmin();

    this.feedbackService.iniciarCarga(
      nuevoEstado
        ? (esDescarga ? `Registrando cobro de ${t.trabajador}...` : (esHoras ? `Registrando cobro de horas de ${t.trabajador}...` : `Registrando pago de ${t.trabajador}...`))
        : (esDescarga ? `Desmarcando cobro de ${t.trabajador}...` : (esHoras ? `Desmarcando cobro de horas de ${t.trabajador}...` : `Desmarcando pago de ${t.trabajador}...`))
    );
    try {
      await this.dataService.cambiarEstadoPago(t.tipo, t.operacionId, t.trabajadorId, nuevoEstado);
      this.feedbackService.finalizarExito(
        nuevoEstado
          ? (esDescarga ? `Descarga de ${t.trabajador} marcada como cobrada` : (esHoras ? `Horas de ${t.trabajador} marcadas como ${esAdmin ? 'pagadas' : 'cobradas'}` : `Embarque de ${t.trabajador} marcado como pagado`))
          : (esDescarga ? `Cobro de ${t.trabajador} desmarcado` : (esHoras ? `Cobro de horas de ${t.trabajador} desmarcado` : `Pago de ${t.trabajador} desmarcado`))
      );
    } catch (err) {
      this.feedbackService.finalizarError('Error al actualizar estado');
    } finally {
      this.guardando.set(false);
    }
  }

  // Generar Reporte PDF Oficial y Descargar o Compartir
  async generarReporte() {
    await this.generarReportePDF();
  }

  async generarReportePDF() {
    if (this.guardando()) return;
    const faenas = this.turnosFiltrados();

    if (faenas.length === 0) {
      this.feedbackService.finalizarAdvertencia('No hay faenas en el filtro actual para generar el PDF');
      return;
    }

    this.guardando.set(true);
    this.feedbackService.iniciarCarga('Generando reporte PDF...', 'Preparando documento oficial...');

    try {
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();

      // 1. ENCABEZADO / MEMBRETE EJECUTIVO
      doc.setFillColor(15, 23, 42); // Navy Slate 900
      doc.rect(14, 12, 4, 14, 'F'); // Barra acento izquierda

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.setTextColor(15, 23, 42);
      doc.text('BOYACONTROL', 21, 18);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text('SISTEMA OFICIAL DE AUDITORÍA Y LIQUIDACIÓN • PATIO 01', 21, 23);

      // Título del documento según filtro
      const tipoOp = this.filtroTipoOperacion();
      const tituloDoc = tipoOp === 'DESCARGA'
        ? 'AUDITORÍA DE BAJADA DE MADERA (CARROS)'
        : tipoOp === 'EMBARQUE'
          ? 'AUDITORÍA DE EMBARQUE DE TRÁILERS'
          : tipoOp === 'HORAS'
            ? 'AUDITORÍA DE HORAS TRABAJADAS'
            : 'AUDITORÍA Y BALANCE OFICIAL DE CUADRILLA';

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(tituloDoc, 14, 33);

      // Metadatos a la derecha
      const emp = this.trabajadorSeleccionado();
      const periodoTexto = (this.fechaDesde() || this.fechaHasta())
        ? `${this.fechaDesde() || 'Inicio'} al ${this.fechaHasta() || 'Hoy'}`
        : (this.filtroPeriodo() === 'todo' ? 'HISTORIAL COMPLETO' : this.filtroPeriodo().toUpperCase());

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(`Fecha Emisión: ${this.fechaHoy}`, pageWidth - 14, 18, { align: 'right' });
      doc.text(`Período: ${periodoTexto}`, pageWidth - 14, 23, { align: 'right' });
      if (emp) {
        doc.text(`Trabajador: ${emp}`, pageWidth - 14, 28, { align: 'right' });
      }

      // Línea divisoria
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.4);
      doc.line(14, 36, pageWidth - 14, 36);

      // 2. CUATRO CAJAS DE MÉTRICAS FINANCIERAS
      const cardY = 40;
      const cardWidth = (pageWidth - 28 - 9) / 4; // 4 cajas con 3mm gap
      const cardHeight = 15;

      const labelPagado = tipoOp === 'DESCARGA' ? 'YA COBRADO' : (tipoOp === 'EMBARQUE' ? 'YA PAGADO' : 'YA PAGADO / COBRADO');
      const labelPendiente = tipoOp === 'DESCARGA' ? 'SALDO POR COBRAR' : (tipoOp === 'EMBARQUE' ? 'SALDO POR LIQUIDAR' : 'SALDO POR LIQUIDAR');
      const labelTotal = tipoOp === 'EMBARQUE' ? 'TOTAL EMBARQUES' : (tipoOp === 'DESCARGA' ? 'TOTAL DESCARGAS' : 'JORNADAS / REGISTROS');
      const cantTotal = (tipoOp === 'EMBARQUE' && !emp) ? `${this.embarquesAgrupados().length} desp.` : `${faenas.length}`;

      const metricas = [
        { label: labelTotal, valor: cantTotal, highlight: false },
        { label: 'TOTAL GENERADO', valor: `$${this.totalRecaudacion().toFixed(2)}`, highlight: false },
        { label: labelPagado, valor: `$${this.totalPagadoCalculado().toFixed(2)}`, highlight: false },
        { label: labelPendiente, valor: `$${this.totalDiferencia().toFixed(2)}`, highlight: true }
      ];

      metricas.forEach((m, idx) => {
        const x = 14 + idx * (cardWidth + 3);
        if (m.highlight) {
          doc.setFillColor(241, 245, 249);
          doc.setDrawColor(15, 23, 42);
        } else {
          doc.setFillColor(255, 255, 255);
          doc.setDrawColor(226, 232, 240);
        }
        doc.roundedRect(x, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(m.label, x + cardWidth / 2, cardY + 5, { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(m.highlight ? 15 : 30, m.highlight ? 23 : 41, m.highlight ? 42 : 59);
        doc.text(m.valor, x + cardWidth / 2, cardY + 11.5, { align: 'center' });
      });

      let currentY = cardY + cardHeight + 8;

      // 3. TABLA 1: BALANCE INDIVIDUAL POR TRABAJADOR
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text('1. BALANCE Y LIQUIDACIÓN POR TRABAJADOR', 14, currentY);
      currentY += 3;

      const filasResumen: any[] = this.resumenTrabajadores().map(r => [
        r.nombre,
        `${r.cantidad_faenas}`,
        `$${r.total_ganado.toFixed(2)}`,
        `$${r.total_pagado.toFixed(2)}`,
        `$${r.total_pendiente.toFixed(2)}`,
        '____________________'
      ]);

      // Fila de totales
      filasResumen.push([
        'TOTAL GENERAL',
        `${faenas.length}`,
        `$${this.totalRecaudacion().toFixed(2)}`,
        `$${this.totalPagadoCalculado().toFixed(2)}`,
        `$${this.totalDiferencia().toFixed(2)}`,
        ''
      ]);

      const colFaenas = tipoOp === 'EMBARQUE' ? 'EMBARQUES' : (tipoOp === 'DESCARGA' ? 'DESCARGAS' : 'FAENAS');
      const colPagado = tipoOp === 'DESCARGA' ? 'YA COBRADO' : (tipoOp === 'EMBARQUE' ? 'YA PAGADO' : 'YA PAGADO / COBRADO');
      const colPendiente = tipoOp === 'DESCARGA' ? 'POR COBRAR' : (tipoOp === 'EMBARQUE' ? 'SALDO PENDIENTE' : 'SALDO PENDIENTE');

      autoTable(doc, {
        startY: currentY,
        margin: { left: 14, right: 14 },
        head: [['TRABAJADOR', colFaenas, 'TOTAL GANADO', colPagado, colPendiente, 'FIRMA CONFORME']],
        body: filasResumen,
        theme: 'grid',
        headStyles: {
          fillColor: [15, 23, 42],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 7.5,
          halign: 'center'
        },
        bodyStyles: {
          fontSize: 7.5,
          textColor: [30, 41, 59]
        },
        columnStyles: {
          0: { halign: 'left', fontStyle: 'bold' },
          1: { halign: 'center' },
          2: { halign: 'right' },
          3: { halign: 'right' },
          4: { halign: 'right', fontStyle: 'bold' },
          5: { halign: 'center', textColor: [148, 163, 184] }
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252]
        },
        didParseCell: (data) => {
          if (data.row.index === filasResumen.length - 1) {
            data.cell.styles.fontStyle = 'bold';
            data.cell.styles.fillColor = [241, 245, 249];
          }
        }
      });

      currentY = (doc as any).lastAutoTable.finalY + 8;

      // 4. TABLA 2: DETALLE CRONOLÓGICO DE EMBARQUES / FAENAS
      if (currentY + 28 > pageHeight) {
        doc.addPage();
        currentY = 16;
      }

      const tituloTabla2 = tipoOp === 'EMBARQUE'
        ? '2. DETALLE CRONOLÓGICO DE EMBARQUES DE TRÁILERS'
        : (tipoOp === 'DESCARGA' ? '2. DETALLE CRONOLÓGICO DE BAJADAS DE MADERA' : '2. DETALLE CRONOLÓGICO DE MOVIMIENTOS Y JORNALES');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(tituloTabla2, 14, currentY);
      currentY += 3;

      const filasDetalle: any[] = [];

      if (tipoOp === 'EMBARQUE' && !emp) {
        for (const grupo of this.embarquesAgrupados()) {
          const obsTxt = grupo.observaciones ? ` • "${grupo.observaciones}"` : '';
          const diaTxt = grupo.diaSemana ? ` (${grupo.diaSemana})` : '';

          // Fila separadora destacada del embarque
          filasDetalle.push([
            {
              content: `EMBARQUE ${grupo.numeroEmbarque}: ${grupo.cantidad_trailers} Tráiler(s) de Bloques • ${grupo.fecha}${diaTxt} • Cuadrilla (${grupo.turnos.length} cargadores a $7.00 c/u) • Total Nómina: $${grupo.total_pago.toFixed(2)}${obsTxt}`,
              colSpan: 7,
              styles: {
                fillColor: [234, 240, 246],
                textColor: [15, 23, 42],
                fontStyle: 'bold',
                fontSize: 7.5,
                halign: 'left'
              }
            }
          ]);

          // Los 4 cargadores de dicho embarque
          for (const f of grupo.turnos) {
            filasDetalle.push([
              f.numero,
              f.fecha,
              f.trabajador,
              'Cargador Tráiler',
              `${grupo.cantidad_trailers} Tráiler(s) ($7.00/pers)`,
              `$${f.monto.toFixed(2)}`,
              f.estado
            ]);
          }
        }
      } else {
        for (const f of faenas) {
          let detalleTexto = '';
          if (f.tipo === 'DESCARGA') {
            if (f.companeros && f.companeros !== 'Solo') {
              detalleTexto = `Descargó con: ${f.companeros}\n${f.detalle}`;
            } else {
              detalleTexto = `Descarga individual (Solo)\n${f.detalle}`;
            }
          } else if (f.tipo === 'EMBARQUE') {
            if (f.companeros && f.companeros !== 'Solo') {
              detalleTexto = `Cuadrilla: ${f.companeros}\n${f.detalle}`;
            } else {
              detalleTexto = f.detalle;
            }
          } else {
            detalleTexto = f.detalle;
          }

          if (f.observaciones) {
            detalleTexto += `\n"${f.observaciones}"`;
          }

          const fechaTexto = f.diaSemana ? `${f.fecha}\n${f.diaSemana}` : f.fecha;

          const tipoLabel = f.tipo === 'DESCARGA'
            ? 'Bajada Carros'
            : (f.tipo === 'EMBARQUE' ? 'Embarque Tráiler' : 'Horas Trabajadas');

          filasDetalle.push([
            f.numero,
            fechaTexto,
            f.trabajador,
            tipoLabel,
            detalleTexto,
            `$${f.monto.toFixed(2)}`,
            f.estado
          ]);
        }
      }

      autoTable(doc, {
        startY: currentY,
        margin: { left: 14, right: 14 },
        head: [['#', 'FECHA', 'TRABAJADOR', 'OPERACIÓN', tipoOp === 'EMBARQUE' ? 'DETALLE EMBARQUE' : 'DETALLE OPERACIÓN', 'MONTO', 'ESTADO']],
        body: filasDetalle,
        theme: 'striped',
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 7,
          halign: 'center'
        },
        bodyStyles: {
          fontSize: 7,
          textColor: [30, 41, 59]
        },
        columnStyles: {
          0: { halign: 'center', cellWidth: 12 },
          1: { halign: 'center', cellWidth: 22 },
          2: { halign: 'left', cellWidth: 30, fontStyle: 'bold' },
          3: { halign: 'center', cellWidth: 24 },
          4: { halign: 'left' },
          5: { halign: 'right', cellWidth: 18, fontStyle: 'bold' },
          6: { halign: 'center', cellWidth: 22 }
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252]
        }
      });

      // 5. PIE DE PÁGINA EN TODAS LAS PÁGINAS
      const totalPaginas = doc.getNumberOfPages();
      for (let i = 1; i <= totalPaginas; i++) {
        doc.setPage(i);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(148, 163, 184);
        doc.setDrawColor(226, 232, 240);
        doc.line(14, pageHeight - 10, pageWidth - 14, pageHeight - 10);
        doc.text(`BoyaControl • Documento Oficial de Auditoría y Liquidación • Patio de Acopio`, 14, pageHeight - 6);
        doc.text(`Página ${i} de ${totalPaginas}`, pageWidth - 14, pageHeight - 6, { align: 'right' });
      }

      // 6. DESCARGA DIRECTA O COMPARTIR NATIVO EN MÓVIL
      const nombreArchivo = `reporte-boyacontrol-${this.fechaHoy}.pdf`;
      const pdfBlob = doc.output('blob');

      // Si el navegador soporta compartir archivos (iOS Safari, Android Chrome, etc.)
      if (typeof navigator !== 'undefined' && 'canShare' in navigator && (navigator as any).canShare) {
        try {
          const pdfFile = new File([pdfBlob], nombreArchivo, { type: 'application/pdf' });
          if ((navigator as any).canShare({ files: [pdfFile] })) {
            await navigator.share({
              title: 'Reporte Oficial BoyaControl',
              text: `Reporte de liquidación y faenas - ${this.fechaHoy}`,
              files: [pdfFile]
            });
            this.feedbackService.finalizarExito('¡Reporte PDF generado y compartido con éxito!');
            return;
          }
        } catch (shareErr: any) {
          if (shareErr.name === 'AbortError') {
            this.feedbackService.ocultar();
            return;
          }
        }
      }

      // Descarga directa a través de jsPDF
      doc.save(nombreArchivo);
      this.feedbackService.finalizarExito('¡Reporte PDF descargado con éxito!');
    } catch (e) {
      console.error('Error generando PDF:', e);
      this.feedbackService.finalizarError('Error generando el archivo PDF');
    } finally {
      this.guardando.set(false);
    }
  }

  async exportarExcel() {
    if (this.guardando()) return;
    const faenas = this.turnosFiltrados();
    if (faenas.length === 0) {
      this.feedbackService.finalizarAdvertencia('No hay registros en el filtro actual para exportar');
      return;
    }

    // Reconstruir exactamente los embarques, horas y descargas visibles en el filtro actual
    const mapaEmb = new Map<string, Set<string>>();
    const mapaDesc = new Map<string, Set<string>>();
    const setHoras = new Set<string>();

    for (const f of faenas) {
      if (f.tipo === 'EMBARQUE') {
        const s = mapaEmb.get(f.operacionId) || new Set<string>();
        s.add(f.trabajadorId);
        mapaEmb.set(f.operacionId, s);
      } else if (f.tipo === 'DESCARGA') {
        const s = mapaDesc.get(f.operacionId) || new Set<string>();
        s.add(f.trabajadorId);
        mapaDesc.set(f.operacionId, s);
      } else if (f.tipo === 'HORAS') {
        setHoras.add(f.operacionId);
      }
    }

    const embarquesExport: EmbarqueTrailer[] = this.dataService.misEmbarques()
      .filter(e => mapaEmb.has(e.id))
      .map(e => {
        const ids = mapaEmb.get(e.id)!;
        const trabs = (e.trabajadores || []).filter(t => ids.has(t.trabajador_id));
        return {
          ...e,
          trabajadores: trabs,
          total_pago: Number(trabs.reduce((sum, t) => sum + Number(t.monto_individual || 0), 0).toFixed(2))
        };
      })
      .filter(e => e.trabajadores.length > 0);

    const horasExport = this.dataService.misHorasTrabajadas().filter(h => setHoras.has(h.id));

    const descargasExport: DescargaMadera[] = this.dataService.misDescargas()
      .filter(d => mapaDesc.has(d.id))
      .map(d => {
        const ids = mapaDesc.get(d.id)!;
        const trabs = (d.trabajadores || []).filter(t => ids.has(t.trabajador_id));
        return {
          ...d,
          trabajadores: trabs,
          total_pago: Number(trabs.reduce((sum, t) => sum + Number(t.monto_individual || 0), 0).toFixed(2))
        };
      })
      .filter(d => d.trabajadores.length > 0);

    const periodoTexto = this.fechaDesde() || this.fechaHasta()
      ? `${this.fechaDesde() || 'Inicio'} al ${this.fechaHasta() || 'Hoy'}`
      : undefined;

    const tipo = this.filtroTipoOperacion();
    const hoy = this.fechaHoy;

    this.guardando.set(true);
    this.feedbackService.iniciarCarga('Generando planilla Excel (.xlsx)...', 'Aplicando formato ejecutivo y fórmulas');

    try {
      if (embarquesExport.length > 0 && horasExport.length === 0 && descargasExport.length === 0) {
        await this.excelExportService.exportarEmbarquesExcel(embarquesExport, {
          periodoTexto,
          nombreArchivo: `planilla-embarques-${hoy}.xlsx`
        });
        this.feedbackService.finalizarExito('¡Planilla de Embarques (.xlsx) exportada con éxito!');
      } else if (horasExport.length > 0 && embarquesExport.length === 0 && descargasExport.length === 0) {
        await this.excelExportService.exportarHorasExcel(horasExport, {
          periodoTexto,
          nombreArchivo: `planilla-horas-laborales-${hoy}.xlsx`
        });
        this.feedbackService.finalizarExito('¡Planilla de Horas Laborales (.xlsx) exportada con éxito!');
      } else {
        const nombreArchivo = tipo === 'DESCARGA'
          ? `planilla-bajadas-carros-${hoy}.xlsx`
          : `planilla-auditoria-boyacontrol-${hoy}.xlsx`;

        await this.excelExportService.exportarAuditoriaCombinadaExcel({
          embarques: embarquesExport,
          horas: horasExport,
          descargas: descargasExport,
          periodoTexto,
          nombreArchivo
        });
        this.feedbackService.finalizarExito('¡Planilla Excel (.xlsx) exportada con éxito!');
      }
    } catch (err) {
      console.error('Error exportando a Excel:', err);
      this.feedbackService.finalizarError('No se pudo generar el archivo Excel');
    } finally {
      this.guardando.set(false);
    }
  }

  imprimirReporte() {
    window.print();
  }

  private mostrarNotificacion(msg: string) {
    this.mensajeExito.set(msg);
    setTimeout(() => this.mensajeExito.set(''), 3000);
  }
}
