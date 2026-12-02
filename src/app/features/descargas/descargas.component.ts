import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DataService } from '../../core/services/data.service';
import { AuthService } from '../../core/services/auth.service';
import { FeedbackService } from '../../core/services/feedback.service';
import { DescargaMadera } from '../../core/models/boya.models';
import {
  obtenerFechaHoyEcuador,
  restarDiasFechaEcuador,
  obtenerInicioMesEcuador
} from '../../core/utils/fecha.utils';

@Component({
  selector: 'app-descargas',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './descargas.component.html',
  styleUrl: './descargas.component.css'
})
export class DescargasComponent {
  dataService = inject(DataService);
  authService = inject(AuthService);
  feedbackService = inject(FeedbackService);
  Math = Math;

  guardando = signal<boolean>(false);
  mostrarFormulario = signal<boolean>(false);
  modoEdicion = signal<boolean>(false);
  idEnEdicion = signal<string | null>(null);

  // FILTROS REACTIVOS COMO SIGNALS
  fechaDesde = signal<string>('');
  fechaHasta = signal<string>('');
  filtroTexto = signal<string>('');

  // MODAL DE ELIMINACIÓN
  modalEliminarAbierto = signal<boolean>(false);
  itemAEliminar = signal<DescargaMadera | null>(null);

  // NOTIFICACIÓN TOAST
  mensajeExito = signal<string>('');

  // DATOS DEL FORMULARIO
  fecha = obtenerFechaHoyEcuador();
  cantidadCarros = signal<number>(1);
  filasPorCarro = signal<number>(3);
  tarifaPorFila = signal<number>(5.00);
  observaciones = '';
  seleccionadosIds = signal<string[]>([]);
  modoRepartoPersonalizado = signal<boolean>(false);
  montosPersonalizados = signal<Record<string, number>>({});

  totalBaseCarro = computed(() => {
    return Number((this.cantidadCarros() * this.filasPorCarro() * this.tarifaPorFila()).toFixed(2));
  });

  trabajadoresSeleccionadosDetalle = computed(() => {
    const lista = this.dataService.trabajadoresParaFaena();
    return this.seleccionadosIds().map(id => {
      const t = lista.find(w => w.id === id);
      const nombre = t ? (t.alias || t.nombre) : 'Trabajador';
      const esYo = t ? this.esMiTrabajador(t) : false;
      return { id, nombre, esYo };
    });
  });

  totalCalculado = computed(() => {
    if (!this.modoRepartoPersonalizado()) {
      return this.totalBaseCarro();
    }
    const ids = this.seleccionadosIds();
    if (ids.length === 0) return this.totalBaseCarro();
    const mapa = this.montosPersonalizados();
    const suma = ids.reduce((acc, id) => acc + Number(mapa[id] ?? 0), 0);
    return Number(suma.toFixed(2));
  });

  diferenciaReparto = computed(() => {
    return Number((this.totalBaseCarro() - this.totalCalculado()).toFixed(2));
  });

  montoPorPersonaCalculado = computed(() => {
    const ids = this.seleccionadosIds();
    if (!this.modoRepartoPersonalizado()) {
      const cant = Math.max(ids.length, 1);
      return Number((this.totalBaseCarro() / cant).toFixed(2));
    }
    if (ids.length === 0) return 0;
    const detalle = this.trabajadoresSeleccionadosDetalle();
    const mi = detalle.find(t => t.esYo) || detalle[0];
    return Number((this.montosPersonalizados()[mi.id] ?? 0).toFixed(2));
  });

  // LISTADO REACTIVO: Se actualiza INMEDIATAMENTE ante cualquier cambio de fecha o texto
  descargasFiltradas = computed(() => {
    const desde = this.fechaDesde();
    const hasta = this.fechaHasta();
    const texto = this.filtroTexto().trim().toLowerCase();

    // Filtra exclusivamente las descargas registradas por el usuario en sesión
    return this.dataService.misDescargas().filter(d => {
      if (desde && d.fecha < desde) return false;
      if (hasta && d.fecha > hasta) return false;
      if (texto) {
        const matchObs = d.observaciones?.toLowerCase().includes(texto);
        const matchTrab = d.trabajadores.some(t => t.trabajador_nombre?.toLowerCase().includes(texto));
        if (!matchObs && !matchTrab) return false;
      }
      return true;
    });
  });

  totalFiltrado = computed(() => {
    return this.descargasFiltradas().reduce((acc, d) => acc + d.total_pago, 0);
  });

  totalACobrar = computed(() => {
    return this.descargasFiltradas().reduce((acc, d) => {
      const miDetalle = this.getMiDetalle(d);
      return acc + (miDetalle ? miDetalle.monto_individual : 0);
    }, 0);
  });

  miTotalPendiente = computed(() => {
    return this.descargasFiltradas().reduce((acc, d) => {
      const miDetalle = this.getMiDetalle(d);
      if (miDetalle && !miDetalle.pagado) {
        return acc + miDetalle.monto_individual;
      }
      return acc;
    }, 0);
  });

  miTotalCobrado = computed(() => {
    return this.descargasFiltradas().reduce((acc, d) => {
      const miDetalle = this.getMiDetalle(d);
      if (miDetalle && miDetalle.pagado) {
        return acc + miDetalle.monto_individual;
      }
      return acc;
    }, 0);
  });

  constructor() {
    this.seleccionarTrabajadorPorDefecto();
  }

  getMiDetalle(d: DescargaMadera) {
    const encontrado = d.trabajadores.find(t => this.authService.esMiTrabajador(t));
    if (encontrado) return encontrado;
    return d.trabajadores[0] || null;
  }

  getCompaneros(d: DescargaMadera) {
    const miDetalle = this.getMiDetalle(d);
    if (!miDetalle) return d.trabajadores;
    return d.trabajadores.filter(t => t.trabajador_id !== miDetalle.trabajador_id);
  }

  esMiTrabajador(t: { id?: string; nombre?: string; alias?: string; trabajador_id?: string; trabajador_nombre?: string }): boolean {
    return this.authService.esMiTrabajador(t);
  }

  seleccionarTrabajadorPorDefecto() {
    const lista = this.dataService.trabajadoresParaFaena();
    const miTrab = lista.find(t => this.authService.esMiTrabajador(t));
    if (miTrab) {
      this.seleccionadosIds.set([miTrab.id]);
    } else {
      const user = this.authService.usuarioActual();
      if (user) {
        const idGenerado = 'trab_' + user.usuario.toLowerCase().replace(/\s+/g, '_');
        const yaExiste = lista.some(t => t.id === idGenerado || t.alias?.toLowerCase() === user.usuario.toLowerCase());
        if (!yaExiste) {
          this.dataService.trabajadores.update(arr => [
            ...arr,
            { id: idGenerado, nombre: user.nombre || user.usuario, alias: user.usuario, activo: true }
          ]);
        }
        this.seleccionadosIds.set([idGenerado]);
      } else if (lista.length > 0) {
        this.seleccionadosIds.set([lista[0].id]);
      }
    }
  }

  async toggleMiPago(d: DescargaMadera) {
    if (this.guardando()) return;
    const miDetalle = this.getMiDetalle(d);
    if (!miDetalle) return;

    this.guardando.set(true);
    const nuevoEstado = !miDetalle.pagado;
    this.feedbackService.iniciarCarga(nuevoEstado ? 'Marcando faena como cobrada...' : 'Desmarcando estado de cobro...');
    try {
      await this.dataService.cambiarEstadoPago('DESCARGA', d.id, miDetalle.trabajador_id, nuevoEstado);
      this.feedbackService.finalizarExito(nuevoEstado ? '✓ Faena marcada como cobrada' : 'Estado de cobro desmarcado');
    } catch (e) {
      this.feedbackService.finalizarError('Error al actualizar estado');
    } finally {
      this.guardando.set(false);
    }
  }

  establecerPeriodo(tipo: 'hoy' | 'semana' | 'abril' | 'mes' | 'todo') {
    const hoy = obtenerFechaHoyEcuador();

    if (tipo === 'hoy') {
      this.fechaDesde.set(hoy);
      this.fechaHasta.set(hoy);
    } else if (tipo === 'semana') {
      this.fechaDesde.set(restarDiasFechaEcuador(7, hoy));
      this.fechaHasta.set(hoy);
    } else if (tipo === 'abril') {
      this.fechaDesde.set('2026-04-20');
      this.fechaHasta.set('2026-04-26');
    } else if (tipo === 'mes') {
      this.fechaDesde.set(obtenerInicioMesEcuador(hoy));
      this.fechaHasta.set(hoy);
    } else {
      this.fechaDesde.set('');
      this.fechaHasta.set('');
      this.filtroTexto.set('');
    }
  }

  limpiarFiltrosFecha() {
    this.fechaDesde.set('');
    this.fechaHasta.set('');
    this.filtroTexto.set('');
  }

  abrirFormularioNuevo() {
    if (this.mostrarFormulario() && !this.modoEdicion()) {
      this.mostrarFormulario.set(false);
      return;
    }
    this.modoEdicion.set(false);
    this.idEnEdicion.set(null);
    this.fecha = obtenerFechaHoyEcuador();
    this.cantidadCarros.set(1);
    this.filasPorCarro.set(3);
    this.tarifaPorFila.set(5.00);
    this.observaciones = '';
    this.modoRepartoPersonalizado.set(false);
    this.montosPersonalizados.set({});
    this.seleccionarTrabajadorPorDefecto();
    this.mostrarFormulario.set(true);
  }

  puedeModificar(d: DescargaMadera): boolean {
    if (this.authService.esAdmin()) return true;
    return this.dataService.esMiRegistro(d);
  }

  esRepartoPersonalizado(d: DescargaMadera): boolean {
    const trabs = d.trabajadores || [];
    if (trabs.length === 0) return false;
    const base = Number((d.cantidad_carros * d.filas_por_carro * (d.tarifa_por_fila || 5)).toFixed(2));
    if (Math.abs(Number(d.total_pago || 0) - base) > 0.05) return true;
    if (trabs.length <= 1) return false;
    const esperado = base / trabs.length;
    return trabs.some(t => Math.abs(Number(t.monto_individual || 0) - esperado) > 0.05);
  }

  iniciarEdicion(d: DescargaMadera) {
    if (!this.puedeModificar(d)) return;
    this.modoEdicion.set(true);
    this.idEnEdicion.set(d.id);
    this.fecha = d.fecha;
    this.cantidadCarros.set(d.cantidad_carros);
    this.filasPorCarro.set(d.filas_por_carro);
    this.tarifaPorFila.set(d.tarifa_por_fila);
    this.observaciones = d.observaciones || '';
    this.seleccionadosIds.set(d.trabajadores.map(t => t.trabajador_id));

    if (this.esRepartoPersonalizado(d)) {
      const mapa: Record<string, number> = {};
      d.trabajadores.forEach(t => {
        mapa[t.trabajador_id] = Number(Number(t.monto_individual || 0).toFixed(2));
      });
      this.montosPersonalizados.set(mapa);
      this.modoRepartoPersonalizado.set(true);
    } else {
      this.modoRepartoPersonalizado.set(false);
      this.montosPersonalizados.set({});
    }

    this.mostrarFormulario.set(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  cancelarEdicion() {
    this.modoEdicion.set(false);
    this.idEnEdicion.set(null);
    this.modoRepartoPersonalizado.set(false);
    this.montosPersonalizados.set({});
    this.mostrarFormulario.set(false);
  }

  activarRepartoPersonalizado(activo: boolean) {
    if (!activo) {
      this.modoRepartoPersonalizado.set(false);
      return;
    }
    this.repartirEnPartesIguales();
    this.modoRepartoPersonalizado.set(true);
  }

  repartirEnPartesIguales() {
    const ids = this.seleccionadosIds();
    const total = this.totalBaseCarro();
    const mapa: Record<string, number> = {};
    if (ids.length > 0) {
      const baseUnit = Math.floor((total * 100) / ids.length) / 100;
      const resto = Number((total - baseUnit * ids.length).toFixed(2));
      ids.forEach((id, idx) => {
        mapa[id] = Number((baseUnit + (idx === 0 ? resto : 0)).toFixed(2));
      });
    }
    this.montosPersonalizados.set(mapa);
  }

  obtenerMontoPersonalizado(id: string): number {
    return Number((this.montosPersonalizados()[id] ?? 0).toFixed(2));
  }

  actualizarMontoTrabajador(id: string, valor: any) {
    const num = Math.max(0, Number(valor));
    const limpio = Number.isNaN(num) ? 0 : Number(num.toFixed(2));
    this.montosPersonalizados.update(mapa => ({
      ...mapa,
      [id]: limpio
    }));
  }

  ajustarMontoPaso(id: string, delta: number) {
    const ids = this.seleccionadosIds();
    const mapa = { ...this.montosPersonalizados() };
    const actual = Number(mapa[id] ?? 0);
    const nuevo = Math.max(0, Number((actual + delta).toFixed(2)));
    const cambioReal = Number((nuevo - actual).toFixed(2));

    // Con 2 trabajadores y total cuadrado, trasladar el monto al otro compañero en 1 solo toque
    if (ids.length === 2 && Math.abs(this.diferenciaReparto()) < 0.01) {
      const otroId = ids.find(x => x !== id)!;
      const otroActual = Number(mapa[otroId] ?? 0);
      const otroNuevo = Number((otroActual - cambioReal).toFixed(2));
      if (otroNuevo >= 0) {
        mapa[id] = nuevo;
        mapa[otroId] = otroNuevo;
        this.montosPersonalizados.set(mapa);
        return;
      }
    }

    mapa[id] = nuevo;
    this.montosPersonalizados.set(mapa);
  }

  cuadrarRestanteEnTrabajador(id: string) {
    const diff = this.diferenciaReparto();
    if (Math.abs(diff) < 0.01) return;
    const actual = this.obtenerMontoPersonalizado(id);
    const nuevo = Math.max(0, Number((actual + diff).toFixed(2)));
    this.actualizarMontoTrabajador(id, nuevo);
  }

  toggleTrabajador(id: string) {
    const actuales = this.seleccionadosIds();
    if (actuales.includes(id)) {
      const nuevos = actuales.filter(i => i !== id);
      this.seleccionadosIds.set(nuevos);
      if (this.modoRepartoPersonalizado()) {
        const mapa = { ...this.montosPersonalizados() };
        delete mapa[id];
        this.montosPersonalizados.set(mapa);
      }
    } else {
      const nuevos = [...actuales, id];
      this.seleccionadosIds.set(nuevos);
      if (this.modoRepartoPersonalizado()) {
        const diff = this.diferenciaReparto();
        const inicial = diff > 0 ? diff : 0;
        this.montosPersonalizados.update(m => ({ ...m, [id]: Number(inicial.toFixed(2)) }));
      }
    }
  }

  estaSeleccionado(id: string): boolean {
    return this.seleccionadosIds().includes(id);
  }

  seleccionarTodosTrabajadores() {
    this.seleccionadosIds.set(this.dataService.trabajadoresParaFaena().map(t => t.id));
    if (this.modoRepartoPersonalizado()) {
      this.repartirEnPartesIguales();
    }
  }

  limpiarSeleccionTrabajadores() {
    this.seleccionadosIds.set([]);
    if (this.modoRepartoPersonalizado()) {
      this.montosPersonalizados.set({});
    }
  }

  async guardarDescarga() {
    if (this.guardando()) return;
    if (this.seleccionadosIds().length === 0) return;

    this.guardando.set(true);
    const esEdicion = Boolean(this.modoEdicion() && this.idEnEdicion());
    this.feedbackService.iniciarCarga(
      esEdicion ? 'Actualizando bajada de madera...' : 'Guardando nueva bajada de madera...',
      'Sincronizando con la nube... por favor espera'
    );

    let montosPayload: Record<string, number> | undefined;
    if (this.modoRepartoPersonalizado()) {
      montosPayload = {};
      for (const tid of this.seleccionadosIds()) {
        montosPayload[tid] = this.obtenerMontoPersonalizado(tid);
      }
    }

    try {
      if (esEdicion) {
        await this.dataService.actualizarDescarga(this.idEnEdicion()!, {
          fecha: this.fecha,
          cantidad_carros: Number(this.cantidadCarros()),
          filas_por_carro: Number(this.filasPorCarro()),
          tarifa_por_fila: Number(this.tarifaPorFila()),
          trabajadores_ids: this.seleccionadosIds(),
          montos_personalizados: montosPayload,
          observaciones: this.observaciones
        });
        this.feedbackService.finalizarExito('¡Bajada de madera actualizada con éxito!');
        this.cancelarEdicion();
      } else {
        await this.dataService.registrarDescarga({
          fecha: this.fecha,
          cantidad_carros: Number(this.cantidadCarros()),
          filas_por_carro: Number(this.filasPorCarro()),
          tarifa_por_fila: Number(this.tarifaPorFila()),
          trabajadores_ids: this.seleccionadosIds(),
          montos_personalizados: montosPayload,
          observaciones: this.observaciones
        });
        this.feedbackService.finalizarExito('¡Nueva bajada guardada con éxito!');
        this.mostrarFormulario.set(false);
        this.modoRepartoPersonalizado.set(false);
        this.montosPersonalizados.set({});
        this.observaciones = '';
      }
    } catch (err) {
      console.error('Error guardando descarga:', err);
      this.feedbackService.finalizarError('Hubo un retraso de conexión. Tus datos se resguardaron localmente.');
    } finally {
      this.guardando.set(false);
    }
  }

  abrirModalEliminar(d: DescargaMadera) {
    if (!this.puedeModificar(d)) return;
    this.itemAEliminar.set(d);
    this.modalEliminarAbierto.set(true);
  }

  cerrarModalEliminar() {
    this.modalEliminarAbierto.set(false);
    this.itemAEliminar.set(null);
  }

  async ejecutarEliminar() {
    if (this.guardando()) return;
    const d = this.itemAEliminar();
    if (!d) return;
    if (!this.puedeModificar(d)) return;

    this.guardando.set(true);
    this.feedbackService.iniciarCarga('Eliminando bajada de madera...', 'Actualizando registros...');
    try {
      await this.dataService.eliminarDescarga(d.id);
      this.cerrarModalEliminar();
      this.feedbackService.finalizarExito('Bajada de madera eliminada');
    } catch (err) {
      console.error(err);
      this.feedbackService.finalizarError('Error al eliminar');
    } finally {
      this.guardando.set(false);
    }
  }

  private mostrarNotificacion(msg: string) {
    this.mensajeExito.set(msg);
    setTimeout(() => this.mensajeExito.set(''), 3000);
  }
}
