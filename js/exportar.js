// ============================================================
// exportar.js — Exportación masiva de horarios docentes
// Modal con filtros multicriterio (cédula, nombre, apellido,
// grupos, niveles y turnos), selección individual/masiva y
// exportación a Excel (SheetJS) e Impresión / PDF.
// Depende de: js/app.js, js/ui.js, SheetJS (XLSX)
// ============================================================

window.Exportar = (() => {

  // ── Constantes ──────────────────────────────────────────────
  const DIAS = [
    { id: 1, nombre: 'Lunes' },
    { id: 2, nombre: 'Martes' },
    { id: 3, nombre: 'Miércoles' },
    { id: 4, nombre: 'Jueves' },
    { id: 5, nombre: 'Viernes' },
  ];

  // ── Estado interno del modal ────────────────────────────────
  let _overlay          = null;
  let _docentes         = [];
  let _turnos           = [];
  let _horariosPorTurno = new Map();
  let _nivelesUnicos    = [];
  let _gruposUnicos     = [];
  let _seleccionados    = new Set();
  let _onKeydown        = null;

  // ════════════════════════════════════════════════════════════
  //  PUNTO DE ENTRADA PÚBLICO
  // ════════════════════════════════════════════════════════════

  /**
   * Abre la ventana modal para seleccionar y exportar horarios
   * semanales de los docentes de la institución.
   */
  async function abrirModalDocentes() {
    if (_overlay) return;

    _seleccionados.clear();
    _crearModal();
    await _cargarDatosExportacion();
  }

  // ════════════════════════════════════════════════════════════
  //  CONSTRUCCIÓN DEL MODAL
  // ════════════════════════════════════════════════════════════

  function _crearModal() {
    _overlay = document.createElement('div');
    _overlay.className = 'modal-overlay';
    _overlay.setAttribute('role', 'dialog');
    _overlay.setAttribute('aria-modal', 'true');
    _overlay.setAttribute('aria-labelledby', 'exp-modal-titulo');

    _overlay.innerHTML = `
      <div class="modal-card modal-card-xl">
        <div class="modal-header">
          <div style="display:flex;align-items:center;gap:.65rem;">
            <i class="fa-solid fa-file-export" style="color:var(--accent-hover);" aria-hidden="true"></i>
            <span class="modal-titulo" id="exp-modal-titulo">Exportar Horarios de Docentes</span>
          </div>
          <button type="button" class="modal-cerrar" id="exp-btn-cerrar" aria-label="Cerrar ventana">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>

        <div class="modal-body" id="exp-modal-body">
          <div class="cargando-overlay" aria-live="polite" aria-busy="true">
            <div class="spinner" role="status" aria-label="Cargando horarios"></div>
            <span>Cargando docentes y grillas horarias...</span>
          </div>
        </div>

        <div class="modal-footer" style="justify-content:space-between;flex-wrap:wrap;">
          <span class="exp-contador" id="exp-footer-resumen">Seleccioná uno o más docentes para exportar</span>
          <div style="display:flex;align-items:center;gap:.55rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" id="exp-btn-cancelar">Cancelar</button>
            <button type="button" class="btn btn-secondary btn-sm" id="exp-btn-pdf" disabled>
              <i class="fa-solid fa-file-pdf" style="color:#ef4444;" aria-hidden="true"></i>
              Imprimir / PDF
            </button>
            <button type="button" class="btn btn-primary btn-sm" id="exp-btn-excel" disabled>
              <i class="fa-solid fa-file-excel" aria-hidden="true"></i>
              Exportar Excel (.xlsx)
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(_overlay);

    _overlay.querySelector('#exp-btn-cerrar')?.addEventListener('click', _cerrarModal);
    _overlay.querySelector('#exp-btn-cancelar')?.addEventListener('click', _cerrarModal);
    _overlay.querySelector('#exp-btn-excel')?.addEventListener('click', _exportarExcel);
    _overlay.querySelector('#exp-btn-pdf')?.addEventListener('click', _exportarPDF);

    _overlay.addEventListener('click', (e) => {
      if (e.target === _overlay) _cerrarModal();
    });

    _onKeydown = (e) => {
      if (e.key === 'Escape') _cerrarModal();
    };
    document.addEventListener('keydown', _onKeydown);
  }

  function _cerrarModal() {
    if (!_overlay) return;
    if (_onKeydown) {
      document.removeEventListener('keydown', _onKeydown);
      _onKeydown = null;
    }
    const el = _overlay;
    _overlay = null;
    el.style.animation = 'none';
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.18s ease';
    setTimeout(() => el.remove(), 190);
  }

  // ════════════════════════════════════════════════════════════
  //  CARGA E INDEXACIÓN DE DATOS
  // ════════════════════════════════════════════════════════════

  async function _cargarDatosExportacion() {
    const body = document.getElementById('exp-modal-body');
    if (!body) return;

    try {
      const res = await fetch(`${App.API_BASE}/docentes/horarios_exportacion`);
      if (!res.ok) throw new Error('No se pudieron cargar los horarios de docentes.');

      const datos = await res.json();
      _procesarDatos(datos);
      _renderizarContenidoModal(body);
    } catch (error) {
      UI.renderizarVacio(
        body,
        'fa-solid fa-triangle-exclamation',
        'Error al cargar datos',
        UI.mensajeError(error)
      );
    }
  }

  function _procesarDatos(datos) {
    const rawDocentes   = datos.docentes || [];
    const rawTurnos     = datos.turnos || [];
    const rawHorarios   = datos.horarios_turno || [];
    const rawClases     = datos.clases || [];
    const rawAsigs      = datos.asignaciones || [];
    const rawExternos   = datos.ocupacion_externa || [];

    // Ordenar turnos: Matutino, Vespertino, luego por id
    _turnos = [...rawTurnos].sort((a, b) => {
      const na = a.nombre.toLowerCase();
      const nb = b.nombre.toLowerCase();
      if (na.includes('matutino') && !nb.includes('matutino')) return -1;
      if (nb.includes('matutino') && !na.includes('matutino')) return 1;
      if (na.includes('vespertino') && !nb.includes('vespertino')) return -1;
      if (nb.includes('vespertino') && !na.includes('vespertino')) return 1;
      return a.id - b.id;
    });

    _horariosPorTurno = new Map();
    _turnos.forEach(t => _horariosPorTurno.set(t.id, []));
    rawHorarios.forEach(h => {
      if (_horariosPorTurno.has(h.id_turno)) {
        _horariosPorTurno.get(h.id_turno).push(h);
      }
    });
    for (const lista of _horariosPorTurno.values()) {
      lista.sort((a, b) => a.numero_hora - b.numero_hora);
    }

    // Mapas auxiliares por docente
    const clasesPorDoc = new Map();
    const gruposPorDoc = new Map();
    const extPorDoc    = new Map();
    const nivelesMap   = new Map();
    const gruposMap    = new Map();

    const registrarGrupoMeta = (idDoc, reg) => {
      if (!gruposPorDoc.has(idDoc)) gruposPorDoc.set(idDoc, new Map());
      gruposPorDoc.get(idDoc).set(reg.id_grupo, {
        id:           reg.id_grupo,
        nombre:       reg.grupo_nombre,
        id_nivel:     reg.id_nivel,
        nivel_nombre: reg.nivel_nombre,
        id_turno:     reg.id_turno,
        turno_nombre: reg.turno_nombre,
      });

      if (!nivelesMap.has(reg.id_nivel)) {
        nivelesMap.set(reg.id_nivel, { id: reg.id_nivel, nombre: reg.nivel_nombre });
      }
      if (!gruposMap.has(reg.id_grupo)) {
        gruposMap.set(reg.id_grupo, {
          id:           reg.id_grupo,
          nombre:       reg.grupo_nombre,
          id_nivel:     reg.id_nivel,
          nivel_nombre: reg.nivel_nombre,
          id_turno:     reg.id_turno,
          turno_nombre: reg.turno_nombre,
        });
      }
    };

    rawAsigs.forEach(a => registrarGrupoMeta(a.id_docente, a));

    rawClases.forEach(c => {
      registrarGrupoMeta(c.id_docente, c);
      if (!clasesPorDoc.has(c.id_docente)) clasesPorDoc.set(c.id_docente, []);
      clasesPorDoc.get(c.id_docente).push(c);
    });

    rawExternos.forEach(e => {
      if (!extPorDoc.has(e.id_docente)) extPorDoc.set(e.id_docente, new Map());
      const idTurno = e.id_turno || (_turnos[0]?.id);
      if (!idTurno) return;
      if (!extPorDoc.get(e.id_docente).has(idTurno)) {
        extPorDoc.get(e.id_docente).set(idTurno, new Set());
      }
      extPorDoc.get(e.id_docente).get(idTurno).add(`${e.dia_semana}:${e.numero_hora}`);
    });

    _nivelesUnicos = Array.from(nivelesMap.values())
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    _gruposUnicos = Array.from(gruposMap.values())
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

    // Construir índice enriquecido por docente
    _docentes = rawDocentes.map(d => {
      const clases = clasesPorDoc.get(d.id) || [];
      const grupos = Array.from((gruposPorDoc.get(d.id) || new Map()).values())
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

      const clasesPorTurno = new Map();
      const turnosActivosIds = new Set();
      clases.forEach(c => {
        turnosActivosIds.add(c.id_turno);
        if (!clasesPorTurno.has(c.id_turno)) clasesPorTurno.set(c.id_turno, new Map());
        const clave = `${c.dia_semana}:${c.numero_hora}`;
        if (!clasesPorTurno.get(c.id_turno).has(clave)) {
          clasesPorTurno.get(c.id_turno).set(clave, []);
        }
        clasesPorTurno.get(c.id_turno).get(clave).push(c);
      });

      const gruposIds  = new Set(grupos.map(g => g.id));
      const nivelesIds = new Set(grupos.map(g => g.id_nivel));
      const turnosIds  = new Set(grupos.map(g => g.id_turno));

      const turnosNombres  = [...new Set(grupos.map(g => g.turno_nombre))];
      const nivelesNombres = [...new Set(grupos.map(g => g.nivel_nombre))];
      const gruposNombres  = grupos.map(g => g.nombre);

      const cedulaLimpia = (d.cedula || '').replace(/[.\-\s]/g, '');
      const partesBusqueda = [
        d.cedula || '',
        cedulaLimpia,
        d.nombre || '',
        d.apellido || '',
        `${d.nombre || ''} ${d.apellido || ''}`,
        `${d.apellido || ''} ${d.nombre || ''}`,
        ...gruposNombres,
        ...gruposNombres.map(n => n.replace(/°/g, '')),
        ...nivelesNombres,
        ...turnosNombres,
      ];

      return {
        ...d,
        clases,
        clasesPorTurno,
        turnosActivosIds,
        ocupacionExterna: extPorDoc.get(d.id) || new Map(),
        grupos,
        gruposIds,
        nivelesIds,
        turnosIds,
        turnosNombres,
        nivelesNombres,
        gruposNombres,
        totalHoras: clases.length,
        textoBusqueda: _normalizar(partesBusqueda.join(' ')),
      };
    });
  }

  // ════════════════════════════════════════════════════════════
  //  RENDERIZADO DE FILTROS Y LISTADO DE DOCENTES
  // ════════════════════════════════════════════════════════════

  function _renderizarContenidoModal(body) {
    body.innerHTML = `
      <div class="exp-filtros-box">
        <div class="input-wrapper">
          <i class="fa-solid fa-magnifying-glass input-icono-izq" aria-hidden="true"></i>
          <input
            type="search"
            id="exp-busqueda"
            class="campo-input exp-input-sm"
            placeholder="Buscar por cédula, nombre, apellido, grupo (ej. 7°1), nivel o turno..."
            aria-label="Filtrar docentes"
          />
        </div>

        <div class="exp-filtros-selects">
          <select id="exp-filtro-turno" class="campo-select exp-select-sm" aria-label="Filtrar por turno">
            <option value="">Todos los turnos</option>
            ${_turnos.map(t => `<option value="${t.id}">${_esc(t.nombre)}</option>`).join('')}
          </select>

          <select id="exp-filtro-nivel" class="campo-select exp-select-sm" aria-label="Filtrar por nivel">
            <option value="">Todos los niveles</option>
            ${_nivelesUnicos.map(n => `<option value="${n.id}">${_esc(n.nombre)}</option>`).join('')}
          </select>

          <select id="exp-filtro-grupo" class="campo-select exp-select-sm" aria-label="Filtrar por grupo">
            <option value="">Todos los grupos</option>
            ${_gruposUnicos.map(g => `<option value="${g.id}">${_esc(g.nombre)} (${_esc(g.turno_nombre)})</option>`).join('')}
          </select>
        </div>

        <div class="exp-filtros-extras">
          <label class="exp-check-label">
            <input type="checkbox" id="exp-solo-con-clases" />
            <span>Solo docentes con clases asignadas</span>
          </label>
          <button type="button" class="btn btn-ghost btn-sm" id="exp-btn-reset-filtros">
            <i class="fa-solid fa-rotate-left" aria-hidden="true"></i>
            Limpiar filtros
          </button>
        </div>
      </div>

      <div class="exp-barra-seleccion">
        <div class="exp-barra-acciones">
          <button type="button" class="btn btn-secondary btn-sm" id="exp-btn-seleccionar-todos">
            <i class="fa-solid fa-check-double" style="color:var(--success);" aria-hidden="true"></i>
            Seleccionar todos
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="exp-btn-limpiar-seleccion">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
            Limpiar selección
          </button>
        </div>
        <span class="exp-contador" id="exp-contador-lista"></span>
      </div>

      <div class="exp-lista-docentes" id="exp-lista-docentes" role="listbox" aria-multiselectable="true"></div>

      <div class="exp-opciones-salida">
        <div class="exp-opcion-disposicion">
          <label for="exp-disposicion-excel">Excel:</label>
          <select id="exp-disposicion-excel" class="campo-select exp-select-sm">
            <option value="pestanas">Una pestaña por docente</option>
            <option value="unificada">Todos en una sola hoja</option>
          </select>
        </div>

        <label class="exp-check-label">
          <input type="checkbox" id="exp-incluir-externa" />
          <span>Incluir ocupación externa (otras instituciones)</span>
        </label>
      </div>
    `;

    // Listeners de filtros
    document.getElementById('exp-busqueda')?.addEventListener('input', _actualizarLista);
    document.getElementById('exp-solo-con-clases')?.addEventListener('change', _actualizarLista);
    document.getElementById('exp-filtro-grupo')?.addEventListener('change', _actualizarLista);

    document.getElementById('exp-filtro-turno')?.addEventListener('change', () => {
      _actualizarOpcionesGrupo();
      _actualizarLista();
    });
    document.getElementById('exp-filtro-nivel')?.addEventListener('change', () => {
      _actualizarOpcionesGrupo();
      _actualizarLista();
    });

    document.getElementById('exp-btn-reset-filtros')?.addEventListener('click', _resetearFiltros);
    document.getElementById('exp-btn-seleccionar-todos')?.addEventListener('click', _seleccionarTodosFiltrados);
    document.getElementById('exp-btn-limpiar-seleccion')?.addEventListener('click', _limpiarSeleccion);

    // Delegación de clic en filas de docentes
    document.getElementById('exp-lista-docentes')?.addEventListener('click', _manejarClickLista);

    _actualizarLista();
    requestAnimationFrame(() => document.getElementById('exp-busqueda')?.focus());
  }

  function _actualizarOpcionesGrupo() {
    const selGrupo = document.getElementById('exp-filtro-grupo');
    if (!selGrupo) return;

    const idTurno = Number(document.getElementById('exp-filtro-turno')?.value) || null;
    const idNivel = Number(document.getElementById('exp-filtro-nivel')?.value) || null;
    const valorPrevio = selGrupo.value;

    const gruposFiltrados = _gruposUnicos.filter(g =>
      (!idTurno || g.id_turno === idTurno) &&
      (!idNivel || g.id_nivel === idNivel)
    );

    selGrupo.innerHTML = '<option value="">Todos los grupos</option>' +
      gruposFiltrados.map(g =>
        `<option value="${g.id}">${_esc(g.nombre)} (${_esc(g.turno_nombre)})</option>`
      ).join('');

    if (valorPrevio && gruposFiltrados.some(g => String(g.id) === valorPrevio)) {
      selGrupo.value = valorPrevio;
    }
  }

  function _resetearFiltros() {
    const busqueda = document.getElementById('exp-busqueda');
    const selTurno = document.getElementById('exp-filtro-turno');
    const selNivel = document.getElementById('exp-filtro-nivel');
    const chkClases = document.getElementById('exp-solo-con-clases');

    if (busqueda) busqueda.value = '';
    if (selTurno) selTurno.value = '';
    if (selNivel) selNivel.value = '';
    if (chkClases) chkClases.checked = false;

    _actualizarOpcionesGrupo();
    const selGrupo = document.getElementById('exp-filtro-grupo');
    if (selGrupo) selGrupo.value = '';

    _actualizarLista();
  }

  function _obtenerDocentesFiltrados() {
    const texto = _normalizar(document.getElementById('exp-busqueda')?.value || '');
    const terminos = texto ? texto.split(/\s+/).filter(Boolean) : [];
    const idTurno = Number(document.getElementById('exp-filtro-turno')?.value) || null;
    const idNivel = Number(document.getElementById('exp-filtro-nivel')?.value) || null;
    const idGrupo = Number(document.getElementById('exp-filtro-grupo')?.value) || null;
    const soloConClases = document.getElementById('exp-solo-con-clases')?.checked === true;

    return _docentes.filter(d => {
      if (soloConClases && d.totalHoras === 0) return false;
      if (idTurno && !d.turnosIds.has(idTurno)) return false;
      if (idNivel && !d.nivelesIds.has(idNivel)) return false;
      if (idGrupo && !d.gruposIds.has(idGrupo)) return false;
      if (terminos.length > 0 && !terminos.every(t => d.textoBusqueda.includes(t))) return false;
      return true;
    });
  }

  function _actualizarLista() {
    const lista = document.getElementById('exp-lista-docentes');
    if (!lista) return;

    const filtrados = _obtenerDocentesFiltrados();

    if (filtrados.length === 0) {
      lista.innerHTML = `
        <div class="estado-vacio" style="padding:2rem 1rem;">
          <i class="fa-solid fa-user-slash" aria-hidden="true"></i>
          <p>No se encontraron docentes con los filtros aplicados.</p>
        </div>
      `;
    } else {
      lista.innerHTML = filtrados.map(d => {
        const marcado = _seleccionados.has(d.id);
        const gruposTxt = d.gruposNombres.length > 0
          ? d.gruposNombres.slice(0, 5).join(', ') + (d.gruposNombres.length > 5 ? ` +${d.gruposNombres.length - 5}` : '')
          : 'Sin grupos';
        const turnosTxt = d.turnosNombres.length > 0 ? d.turnosNombres.join(' · ') : '';

        return `
          <div class="exp-docente-fila ${marcado ? 'seleccionado' : ''}" data-docente-id="${d.id}" role="option" aria-selected="${marcado}">
            <input type="checkbox" class="exp-docente-check" ${marcado ? 'checked' : ''} aria-label="Seleccionar a ${_esc(d.apellido)}, ${_esc(d.nombre)}" />
            <div class="exp-docente-info">
              <div class="exp-docente-cabecera">
                <span class="exp-docente-nombre">${_esc(d.apellido)}, ${_esc(d.nombre)}</span>
                <span class="exp-docente-cedula">C.I. ${_esc(d.cedula || 'S/D')}</span>
              </div>
              <div class="exp-docente-meta">
                <span class="badge ${d.totalHoras > 0 ? 'badge-azul' : 'badge-gris'}">${d.totalHoras} hs</span>
                ${turnosTxt ? `<span class="badge badge-accent">${_esc(turnosTxt)}</span>` : ''}
                <span class="badge badge-gris" title="${_esc(d.gruposNombres.join(', '))}">${_esc(gruposTxt)}</span>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }

    _actualizarContadoresYBotones(filtrados);
  }

  function _manejarClickLista(e) {
    const fila = e.target.closest('.exp-docente-fila');
    if (!fila) return;

    const idDocente = Number(fila.dataset.docenteId);
    if (!idDocente) return;

    if (_seleccionados.has(idDocente)) {
      _seleccionados.delete(idDocente);
    } else {
      _seleccionados.add(idDocente);
    }

    const marcado = _seleccionados.has(idDocente);
    fila.classList.toggle('seleccionado', marcado);
    fila.setAttribute('aria-selected', String(marcado));
    const chk = fila.querySelector('.exp-docente-check');
    if (chk) chk.checked = marcado;

    _actualizarContadoresYBotones(_obtenerDocentesFiltrados());
  }

  function _seleccionarTodosFiltrados() {
    const filtrados = _obtenerDocentesFiltrados();
    if (filtrados.length === 0) {
      UI.mostrarToast('No hay docentes visibles para seleccionar.', 'warning');
      return;
    }
    filtrados.forEach(d => _seleccionados.add(d.id));
    _actualizarLista();
  }

  function _limpiarSeleccion() {
    _seleccionados.clear();
    _actualizarLista();
  }

  function _actualizarContadoresYBotones(filtrados) {
    const total = _docentes.length;
    const visibles = filtrados.length;
    const selTotal = _seleccionados.size;
    const selVisibles = filtrados.filter(d => _seleccionados.has(d.id)).length;

    const elContador = document.getElementById('exp-contador-lista');
    if (elContador) {
      elContador.innerHTML = `<strong>${selTotal}</strong> seleccionado${selTotal !== 1 ? 's' : ''} · mostrando ${visibles} de ${total} (${selVisibles} marcados)`;
    }

    const elFooter = document.getElementById('exp-footer-resumen');
    if (elFooter) {
      elFooter.innerHTML = selTotal > 0
        ? `Listo para exportar <strong>${selTotal}</strong> docente${selTotal !== 1 ? 's' : ''}`
        : 'Seleccioná uno o más docentes para exportar';
    }

    const btnExcel = document.getElementById('exp-btn-excel');
    const btnPdf   = document.getElementById('exp-btn-pdf');
    if (btnExcel) btnExcel.disabled = selTotal === 0;
    if (btnPdf)   btnPdf.disabled   = selTotal === 0;
  }

  // ════════════════════════════════════════════════════════════
  //  EXPORTACIÓN MASIVA A EXCEL (.xlsx)
  // ════════════════════════════════════════════════════════════

  function _obtenerTurnosParaDocente(doc, incluirExterna) {
    const conActividad = _turnos.filter(t => {
      const horas = _horariosPorTurno.get(t.id) || [];
      if (horas.length === 0) return false;
      const tieneClases = doc.turnosActivosIds.has(t.id);
      const tieneExt = incluirExterna && (doc.ocupacionExterna.get(t.id)?.size > 0);
      return tieneClases || tieneExt;
    });

    if (conActividad.length > 0) return conActividad;
    return _turnos.filter(t => (_horariosPorTurno.get(t.id) || []).length > 0);
  }

  function _construirBloqueDocenteAOA(doc, incluirExterna) {
    const turnosDoc = _obtenerTurnosParaDocente(doc, incluirExterna);
    const filas = [];
    const fecha = new Date().toLocaleDateString('es-UY');

    filas.push([`HORARIO SEMANAL DOCENTE — ${(doc.apellido || '').toUpperCase()}, ${(doc.nombre || '').toUpperCase()}`]);
    filas.push([`C.I.: ${doc.cedula || 'S/D'} | Total Horas Liceo: ${doc.totalHoras} hs | Emitido: ${fecha}`]);

    if (turnosDoc.length === 0) {
      filas.push(['No hay turnos con franjas horarias configuradas en el sistema.']);
      return filas;
    }

    turnosDoc.forEach(turno => {
      const horas = _horariosPorTurno.get(turno.id) || [];
      const clasesTurno = doc.clasesPorTurno.get(turno.id) || new Map();
      const extTurno = doc.ocupacionExterna.get(turno.id) || new Set();

      filas.push([]);
      filas.push([`TURNO: ${turno.nombre.toUpperCase()}`]);
      filas.push(['HORA', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES']);

      let totalTurnoLiceo = 0;
      let totalTurnoExt = 0;

      horas.forEach(h => {
        const horaTexto = `${h.numero_hora}° (${_formatearHora(h.hora_inicio)} - ${_formatearHora(h.hora_fin)})`;
        const filaHora = [horaTexto];

        DIAS.forEach(d => {
          const clave = `${d.id}:${h.numero_hora}`;
          const clasesCelda = clasesTurno.get(clave) || [];
          const ocupadoExt = extTurno.has(clave);

          if (clasesCelda.length > 0) {
            totalTurnoLiceo += clasesCelda.length;
            const textoCelda = clasesCelda
              .map(c => `${c.grupo_nombre || ''}\n${c.asignatura_nombre || ''}`.trim())
              .join('\n---\n');
            filaHora.push(textoCelda);
          } else if (incluirExterna && ocupadoExt) {
            totalTurnoExt++;
            filaHora.push('No disponible\n(Ocupado externo)');
          } else {
            filaHora.push(incluirExterna ? 'Disponible' : '');
          }
        });

        filas.push(filaHora);
      });

      const resumen = [`RESUMEN ${turno.nombre.toUpperCase()}:`, `Clases Liceo: ${totalTurnoLiceo} hs`];
      if (incluirExterna) resumen.push(`Ocupado Externo: ${totalTurnoExt} hs`);
      filas.push(resumen);
    });

    return filas;
  }

  function _generarNombreHojaUnico(doc, nombresUsados) {
    const baseLimpia = `${doc.apellido || ''}_${doc.nombre || ''}`
      .replace(/[:\\\/\?\*\[\]]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '') || `Docente_${doc.id}`;

    let candidato = baseLimpia.substring(0, 31);
    let sufijo = 2;
    while (nombresUsados.has(candidato.toLowerCase())) {
      const tag = `_${sufijo++}`;
      candidato = baseLimpia.substring(0, 31 - tag.length) + tag;
    }
    nombresUsados.add(candidato.toLowerCase());
    return candidato;
  }

  function _exportarExcel() {
    if (typeof XLSX === 'undefined') {
      UI.mostrarToast('La librería de exportación Excel no está disponible.', 'error');
      return;
    }

    const seleccionados = _docentes.filter(d => _seleccionados.has(d.id));
    if (seleccionados.length === 0) {
      UI.mostrarToast('Seleccioná al menos un docente para exportar.', 'warning');
      return;
    }

    try {
      const disposicion = document.getElementById('exp-disposicion-excel')?.value || 'pestanas';
      const incluirExterna = document.getElementById('exp-incluir-externa')?.checked === true;
      const wb = XLSX.utils.book_new();
      const anchos = [
        { wch: 22 },
        { wch: 26 },
        { wch: 26 },
        { wch: 26 },
        { wch: 26 },
        { wch: 26 },
      ];

      if (disposicion === 'unificada') {
        const matrizGlobal = [];
        seleccionados.forEach((doc, idx) => {
          if (idx > 0) {
            matrizGlobal.push([]);
            matrizGlobal.push([]);
          }
          matrizGlobal.push(..._construirBloqueDocenteAOA(doc, incluirExterna));
        });

        const ws = XLSX.utils.aoa_to_sheet(matrizGlobal);
        ws['!cols'] = anchos;
        XLSX.utils.book_append_sheet(wb, ws, 'Horarios_Docentes');
      } else {
        const nombresUsados = new Set();
        seleccionados.forEach(doc => {
          const filas = _construirBloqueDocenteAOA(doc, incluirExterna);
          const ws = XLSX.utils.aoa_to_sheet(filas);
          ws['!cols'] = anchos;
          XLSX.utils.book_append_sheet(wb, ws, _generarNombreHojaUnico(doc, nombresUsados));
        });
      }

      const fechaISO = new Date().toISOString().slice(0, 10);
      const nombreArchivo = seleccionados.length === 1
        ? `Horario_Docente_${_sanitizarArchivo(seleccionados[0].apellido)}_${_sanitizarArchivo(seleccionados[0].nombre)}.xlsx`
        : `Horarios_Docentes_${fechaISO}.xlsx`;

      XLSX.writeFile(wb, nombreArchivo);
      UI.mostrarToast(`Se exportaron ${seleccionados.length} docente${seleccionados.length > 1 ? 's' : ''} en "${nombreArchivo}".`, 'success');
    } catch (error) {
      console.error('Error al exportar horarios masivos a Excel:', error);
      UI.mostrarToast('Ocurrió un error al generar el archivo Excel.', 'error');
    }
  }

  // ════════════════════════════════════════════════════════════
  //  IMPRESIÓN / PDF MULTIPÁGINA
  // ════════════════════════════════════════════════════════════

  function _renderizarHTMLDocenteImpresion(doc, incluirExterna) {
    const turnosDoc = _obtenerTurnosParaDocente(doc, incluirExterna);
    const fecha = new Date().toLocaleDateString('es-UY');

    let tablasHTML = '';
    if (turnosDoc.length === 0) {
      tablasHTML = '<p style="color:#64748b;font-size:9pt;">No hay turnos con horas configuradas.</p>';
    } else {
      turnosDoc.forEach(turno => {
        const horas = _horariosPorTurno.get(turno.id) || [];
        const clasesTurno = doc.clasesPorTurno.get(turno.id) || new Map();
        const extTurno = doc.ocupacionExterna.get(turno.id) || new Set();

        let totalTurnoLiceo = 0;
        let totalTurnoExt = 0;

        const tbody = horas.map(h => {
          const rango = `${_formatearHora(h.hora_inicio)} - ${_formatearHora(h.hora_fin)}`;
          const celdas = DIAS.map(d => {
            const clave = `${d.id}:${h.numero_hora}`;
            const clasesCelda = clasesTurno.get(clave) || [];
            const ocupadoExt = extTurno.has(clave);

            if (clasesCelda.length > 0) {
              totalTurnoLiceo += clasesCelda.length;
              const contenido = clasesCelda.map(c =>
                `<div><strong>${_esc(c.grupo_nombre)}</strong>${c.asignatura_nombre ? `<br><span style="font-size:8pt;">${_esc(c.asignatura_nombre)}</span>` : ''}</div>`
              ).join('');
              return `<td class="celda-liceo">${contenido}</td>`;
            }

            if (incluirExterna && ocupadoExt) {
              totalTurnoExt++;
              return `
                <td class="celda-externo">
                  <span>No disponible</span>
                  <br><span style="font-size:7.5pt;opacity:0.85;">(Otra instit.)</span>
                </td>
              `;
            }

            return `<td class="celda-libre">${incluirExterna ? 'Disponible' : ''}</td>`;
          }).join('');

          return `
            <tr>
              <td class="col-hora">
                <strong>Hora ${_esc(h.numero_hora)}</strong>
                <br><span style="font-size:8pt;color:#64748b;">${_esc(rango)}</span>
              </td>
              ${celdas}
            </tr>
          `;
        }).join('');

        const resumenTurno = incluirExterna
          ? `Clases Liceo: <strong>${totalTurnoLiceo} hs</strong> | No Disponible: <strong>${totalTurnoExt} hs</strong>`
          : `Clases Liceo: <strong>${totalTurnoLiceo} hs</strong>`;

        tablasHTML += `
          <div class="print-turno-box">
            <h3 class="print-turno-titulo">
              Turno ${_esc(turno.nombre)}
              <span style="float:right;font-size:8.5pt;font-weight:normal;color:#475569;">${resumenTurno}</span>
            </h3>
            <table>
              <thead>
                <tr>
                  <th style="width:16%;">Hora</th>
                  ${DIAS.map(d => `<th>${_esc(d.nombre)}</th>`).join('')}
                </tr>
              </thead>
              <tbody>${tbody}</tbody>
            </table>
          </div>
        `;
      });
    }

    const gruposTxt = doc.gruposNombres.length > 0 ? doc.gruposNombres.join(', ') : 'Sin grupos';

    return `
      <section class="docente-pagina">
        <div class="print-header">
          <div>
            <h1 class="print-title">HORARIO SEMANAL DOCENTE</h1>
            <p class="print-sub">Sistema de Gestión Académica y Horarios</p>
          </div>
          <div style="text-align:right;font-size:8.5pt;color:#64748b;">
            Emitido el ${fecha}
          </div>
        </div>

        <div class="print-docente-info">
          <div>Docente: <span class="print-docente-nombre">${_esc(doc.apellido)}, ${_esc(doc.nombre)}</span></div>
          <div>C.I.: <strong>${_esc(doc.cedula || 'S/D')}</strong></div>
          <div>Grupos: <strong>${_esc(gruposTxt)}</strong></div>
          <div>Total Liceo: <strong>${doc.totalHoras} hs</strong></div>
        </div>

        ${tablasHTML}

        <div class="print-firmas">
          <div>
            <div class="linea-firma"></div>
            <span>Firma del Docente</span>
          </div>
          <div>
            <div class="linea-firma"></div>
            <span>Firma Dirección / Administración</span>
          </div>
        </div>
      </section>
    `;
  }

  function _exportarPDF() {
    const seleccionados = _docentes.filter(d => _seleccionados.has(d.id));
    if (seleccionados.length === 0) {
      UI.mostrarToast('Seleccioná al menos un docente para imprimir.', 'warning');
      return;
    }

    const incluirExterna = document.getElementById('exp-incluir-externa')?.checked === true;
    const paginasHTML = seleccionados
      .map(doc => _renderizarHTMLDocenteImpresion(doc, incluirExterna))
      .join('');

    const ventana = window.open('', '_blank');
    if (!ventana) {
      UI.mostrarToast('El navegador bloqueó la ventana de impresión. Habilitá las ventanas emergentes.', 'error');
      return;
    }

    const tituloDoc = seleccionados.length === 1
      ? `Horario — ${_esc(seleccionados[0].apellido)}, ${_esc(seleccionados[0].nombre)}`
      : `Horarios Docentes (${seleccionados.length})`;

    ventana.document.write(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>${tituloDoc}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background: #fff;
      margin: 0;
      padding: 0;
      font-size: 10pt;
      line-height: 1.3;
    }
    .docente-pagina {
      page-break-after: always;
    }
    .docente-pagina:last-child {
      page-break-after: auto;
    }
    .print-header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .print-title {
      font-size: 14pt;
      font-weight: 800;
      letter-spacing: -0.02em;
      margin: 0 0 3px 0;
      color: #0f172a;
    }
    .print-sub {
      font-size: 9pt;
      color: #475569;
      margin: 0;
    }
    .print-docente-info {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 12px;
      margin-bottom: 12px;
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 9.5pt;
    }
    .print-docente-nombre {
      font-weight: 700;
      color: #1e293b;
    }
    .print-turno-box {
      margin-bottom: 14px;
      page-break-inside: avoid;
    }
    .print-turno-titulo {
      font-size: 10.5pt;
      font-weight: 700;
      background: #f1f5f9;
      padding: 5px 10px;
      border-left: 4px solid #4f46e5;
      margin: 0 0 6px 0;
      border-radius: 0 4px 4px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 6px;
      font-size: 8.5pt;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 5px 6px;
      text-align: center;
      vertical-align: middle;
    }
    th {
      background: #f8fafc;
      font-weight: 700;
      color: #334155;
      text-transform: uppercase;
      font-size: 8pt;
      letter-spacing: 0.03em;
    }
    .col-hora {
      font-weight: 600;
      width: 17%;
      background: #f8fafc;
      text-align: left;
    }
    .celda-liceo {
      background: #eef2ff !important;
      color: #3730a3 !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .celda-externo {
      background: #fef2f2 !important;
      color: #991b1b !important;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .celda-libre {
      color: #64748b;
      height: 28px;
    }
    .print-firmas {
      margin-top: 32px;
      display: flex;
      justify-content: space-between;
      padding: 0 40px;
      font-size: 9pt;
      text-align: center;
      page-break-inside: avoid;
    }
    .linea-firma {
      width: 180px;
      border-top: 1px solid #64748b;
      margin-bottom: 4px;
    }
  </style>
</head>
<body>
  ${paginasHTML}
  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 250);
    };
  <\/script>
</body>
</html>`);
    ventana.document.close();
  }

  // ════════════════════════════════════════════════════════════
  //  UTILIDADES
  // ════════════════════════════════════════════════════════════

  function _normalizar(texto) {
    return String(texto || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function _formatearHora(hora) {
    if (!hora) return '';
    const partes = String(hora).split(':');
    return partes.length >= 2 ? `${partes[0]}:${partes[1]}` : hora;
  }

  function _sanitizarArchivo(texto) {
    return String(texto || 'Docente').trim().replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  function _esc(texto) {
    if (texto == null) return '';
    return String(texto)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ── API Pública ─────────────────────────────────────────────
  return {
    abrirModalDocentes,
  };

})();
