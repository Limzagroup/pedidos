const URL_API_GUIAS = 'https://script.google.com/macros/s/AKfycbxeYswqTQmRL6vftwel16xyvIp7AZqg5PjVQaqWvd_AdoRS8t1aLgZkj5_uml_IkWH0vA/exec';
    const URL_PLANTILLA_GUIA = new URL('./plantilla-guia-despacho.pdf', document.currentScript.src);
    const db = window.LimzaDB && window.LimzaDB.client;
    const seccionGuias = document.getElementById('guiasSection');
    const modoPanelAdmin = Boolean(seccionGuias);
    const mainGuias = seccionGuias || document.querySelector('main');
    const formularioGuias = document.getElementById('formularioGuias');
    const botonGenerarGuias = document.getElementById('btnGenerarGuias');
    const estadoGuias = document.getElementById('estadoGuias');
    const estadoSesionGuias = document.getElementById('estadoSesionGuias');
    const seleccionarCarpetaPdf = document.getElementById('seleccionarCarpetaPdf');
    const textoBotonCarpetaPdf = document.getElementById('textoBotonCarpetaPdf');
    const estadoCarpetaPdf = document.getElementById('estadoCarpetaPdf');
    const nombreClienteInput = document.getElementById('nombreCliente');
    const sugerenciasClientes = document.getElementById('sugerenciasClientes');
    const numeroGuiaInput = document.getElementById('numeroGuia');
    const numeroGuiaInicial = 540;
    const pdfError = 'No se pudo generar el PDF. Recarga la página e inténtalo de nuevo.';
    const modoPruebaLocalGuias = ['localhost', '127.0.0.1'].includes(window.location.hostname) &&
      new URLSearchParams(window.location.search).get('localGuideTest') === '1';
    const clientePruebaLocal = {
      nombre: 'CLIENTE DE PRUEBA',
      rif: 'J-00000000-0',
      direccionCliente: 'DIRECCION FICTICIA - NO USAR',
      telefonoCliente: '0000000000',
      nombreVendedor: 'VENDEDOR DE PRUEBA',
      telefonoVendedor: '0000000000'
    };
    const numeroGuiaPruebaLocal = 999999;
    let clientesGuias = [];
    let clienteGuiaSeleccionado = null;
    let correlativoDisponible = false;
    let carpetaPdfGuias = null;
    let plantillaGuiaDocumentoPromise = null;
    let inicializacionGuiasEnCurso = null;
    let clientesGuiasCargados = false;
    const BD_CARPETA_PDF = 'limzagroupGuias';

    function volverAlPanelAdmin() {
      window.location.replace(modoPanelAdmin ? './admin-catalogo.html' : '../admin-catalogo.html');
    }

    function abrirBaseDatosCarpeta() {
      return new Promise((resolve, reject) => {
        const solicitud = indexedDB.open(BD_CARPETA_PDF, 1);
        solicitud.onupgradeneeded = () => solicitud.result.createObjectStore('configuracion');
        solicitud.onsuccess = () => resolve(solicitud.result);
        solicitud.onerror = () => reject(solicitud.error);
      });
    }

    async function guardarCarpetaPdf(carpeta) {
      const bd = await abrirBaseDatosCarpeta();
      await new Promise((resolve, reject) => {
        const transaccion = bd.transaction('configuracion', 'readwrite');
        transaccion.objectStore('configuracion').put(carpeta, 'directorioPdfGuias');
        transaccion.oncomplete = resolve;
        transaccion.onerror = () => reject(transaccion.error);
      });
      bd.close();
    }

    async function recuperarCarpetaPdf() {
      const bd = await abrirBaseDatosCarpeta();
      const carpeta = await new Promise((resolve, reject) => {
        const solicitud = bd.transaction('configuracion', 'readonly').objectStore('configuracion').get('directorioPdfGuias');
        solicitud.onsuccess = () => resolve(solicitud.result);
        solicitud.onerror = () => reject(solicitud.error);
      });
      bd.close();
      return carpeta || null;
    }

    async function pedirPermisoCarpeta(carpeta, permitirSolicitar = false) {
      if (!carpeta?.queryPermission || !carpeta?.requestPermission) return false;
      let permiso = await carpeta.queryPermission({ mode: 'readwrite' });
      if (permiso !== 'granted' && permitirSolicitar) {
        permiso = await carpeta.requestPermission({ mode: 'readwrite' });
      }
      return permiso === 'granted';
    }

    async function seleccionarCarpetaGuias() {
      if (!window.showDirectoryPicker) {
        estadoCarpetaPdf.textContent = 'Esta función requiere un navegador compatible, como Chrome o Microsoft Edge actualizado.';
        return;
      }
      try {
        carpetaPdfGuias = await window.showDirectoryPicker({ mode: 'readwrite' });
        if (!await pedirPermisoCarpeta(carpetaPdfGuias, true)) {
          estadoCarpetaPdf.textContent = 'Concede permiso de lectura y escritura en la ventana del navegador.';
          return;
        }
        await guardarCarpetaPdf(carpetaPdfGuias);
        estadoCarpetaPdf.textContent = `Carpeta guardada: ${carpetaPdfGuias.name}`;
        textoBotonCarpetaPdf.textContent = 'Cambiar carpeta';
      } catch (error) {
        if (error.name !== 'AbortError') {
          console.error('No se pudo guardar la carpeta seleccionada:', error);
          estadoCarpetaPdf.textContent = 'No se pudo guardar la carpeta seleccionada.';
        }
      }
    }

    async function guardarPdfEnCarpeta(blob, nombreArchivo) {
      if (!window.showDirectoryPicker || !carpetaPdfGuias) return false;
      const permisoConcedido = await pedirPermisoCarpeta(carpetaPdfGuias, false);
      if (!permisoConcedido) {
        estadoCarpetaPdf.textContent = 'Pulsa Cambiar carpeta para autorizar el guardado.';
        return false;
      }
      try {
        const archivo = await carpetaPdfGuias.getFileHandle(nombreArchivo, { create: true });
        const escritura = await archivo.createWritable();
        await escritura.write(blob);
        await escritura.close();
        return true;
      } catch (error) {
        console.error('No se pudo escribir el PDF en la carpeta seleccionada:', error);
        estadoCarpetaPdf.textContent = 'No se pudo guardar el PDF en la carpeta seleccionada.';
        return false;
      }
    }

    function crearNombreArchivoGuia(guia) {
      const limpiarNombreArchivo = valor => valor
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9_-]+/gi, '-')
        .replace(/^-+|-+$/g, '');
      const numeroSeguro = String(guia.numeroGuia).padStart(6, '0');
      const clienteSeguro = limpiarNombreArchivo(guia.nombreCliente) || 'cliente';
      return `GUIA DESPACHO CAJAS ${numeroSeguro} ${clienteSeguro}.pdf`;
    }

    function normalizarBusquedaCliente(valor) {
      return String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }

    function cerrarSugerenciasClientes() {
      sugerenciasClientes.hidden = true;
      nombreClienteInput.setAttribute('aria-expanded', 'false');
    }

    function completarDatosCliente(cliente) {
      clienteGuiaSeleccionado = cliente;
      if (cliente) nombreClienteInput.value = cliente.nombre;
      document.getElementById('direccionCliente').value = cliente ? cliente.direccionCliente || '' : '';
      document.getElementById('telefonoCliente').value = cliente ? cliente.telefonoCliente || '' : '';
      document.getElementById('numeroDocumento').value = '';
      document.getElementById('nombreVendedor').value = cliente ? cliente.nombreVendedor || '' : '';
      document.getElementById('telefonoVendedor').value = cliente ? cliente.telefonoVendedor || '' : '';
      cerrarSugerenciasClientes();
    }

    function mostrarSugerenciasClientes() {
      const busqueda = normalizarBusquedaCliente(nombreClienteInput.value);
      sugerenciasClientes.replaceChildren();
      if (!busqueda) {
        cerrarSugerenciasClientes();
        return;
      }

      const coincidencias = clientesGuias
        .map((cliente, indice) => ({ cliente, indice }))
        .filter(({ cliente }) => normalizarBusquedaCliente(`${cliente.nombre} ${cliente.rif}`).includes(busqueda))
        .slice(0, 50);

      if (!coincidencias.length) {
        const vacio = document.createElement('li');
        vacio.className = 'client-suggestions-empty';
        vacio.textContent = 'No se encontraron clientes con ese nombre o RIF.';
        sugerenciasClientes.appendChild(vacio);
      } else {
        coincidencias.forEach(({ cliente, indice }) => {
          const item = document.createElement('li');
          const opcion = document.createElement('button');
          const nombre = document.createElement('span');
          const documento = document.createElement('span');
          opcion.type = 'button';
          opcion.setAttribute('role', 'option');
          opcion.dataset.indiceCliente = String(indice);
          nombre.className = 'client-suggestion-name';
          nombre.textContent = cliente.nombre;
          documento.className = 'client-suggestion-document';
          documento.textContent = cliente.rif ? `RIF: ${cliente.rif}` : '';
          opcion.append(nombre, documento);
          item.appendChild(opcion);
          sugerenciasClientes.appendChild(item);
        });
      }

      sugerenciasClientes.hidden = false;
      nombreClienteInput.setAttribute('aria-expanded', 'true');
    }

    function mostrarEstadoSesionGuias(mensaje, error = false) {
      estadoSesionGuias.textContent = mensaje;
      estadoSesionGuias.className = `session-status${error ? ' error' : ''}`;
    }

    async function cargarClientesGuias(accessToken) {
      nombreClienteInput.disabled = true;
      mostrarEstadoSesionGuias('Cargando clientes desde la hoja…');
      try {
        const respuesta = await fetch(URL_API_GUIAS, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8', 'Accept': 'application/json' },
          body: JSON.stringify({ action: 'obtenerClientes', accessToken })
        });
        const texto = await respuesta.text();
        let resultado;
        try {
          resultado = JSON.parse(texto);
        } catch (error) {
          throw new Error('El servidor no devolvió JSON válido. Comprueba que el Apps Script esté publicado.');
        }
        if (!respuesta.ok || !resultado.exito || !Array.isArray(resultado.clientes)) {
          throw new Error(resultado.mensaje || 'No se pudieron cargar los clientes.');
        }

        const correlativo = await solicitarCorrelativoGuia('obtenerCorrelativoGuia', accessToken);
        numeroGuiaInput.value = String(correlativo);
        correlativoDisponible = true;
        clientesGuias = resultado.clientes.filter(cliente => cliente && String(cliente.nombre || '').trim());
        nombreClienteInput.value = '';
        nombreClienteInput.placeholder = 'Escribe un nombre o RIF para buscar';
        clienteGuiaSeleccionado = null;
        nombreClienteInput.disabled = clientesGuias.length === 0;
        if (!clientesGuias.length) {
          mostrarEstadoSesionGuias('No hay clientes disponibles en la pestaña CLIENTES.', true);
          return false;
        }
        mostrarEstadoSesionGuias(`${clientesGuias.length} cliente(s) cargados. Selecciona uno para completar sus datos.`);
        return true;
      } catch (error) {
        console.error('Error al cargar clientes para las guías:', error);
        correlativoDisponible = false;
        mostrarEstadoSesionGuias(error.message || 'No se pudieron cargar los clientes. Inténtalo de nuevo.', true);
        estadoGuias.textContent = 'No se pudo consultar el correlativo compartido de las guías. Inténtalo de nuevo.';
        estadoGuias.className = 'status-message mt-3 mb-1 error';
        return false;
      }
    }

    async function solicitarCorrelativoGuia(action, accessToken) {
      const respuesta = await fetch(URL_API_GUIAS, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8', 'Accept': 'application/json' },
        body: JSON.stringify({ action, accessToken })
      });
      const texto = await respuesta.text();
      let resultado;
      try {
        resultado = JSON.parse(texto);
      } catch (error) {
        throw new Error('El servidor no devolvió JSON válido para el correlativo. Comprueba que el Apps Script esté publicado.');
      }
      const correlativo = Number(resultado.correlativo);
      if (!respuesta.ok || !resultado.exito ||
          !Number.isSafeInteger(correlativo) || correlativo < numeroGuiaInicial) {
        throw new Error(resultado.mensaje || 'No se pudo obtener el correlativo compartido.');
      }
      return correlativo;
    }

    async function obtenerTokenAdminGuias() {
      if (!db) throw new Error('No se pudo inicializar Supabase.');
      const { data, error } = await db.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        volverAlPanelAdmin();
        throw new Error('La sesión administrativa ya no está activa.');
      }
      return data.session.access_token;
    }

    async function inicializarSesionGuias() {
      if (modoPruebaLocalGuias) {
        clientesGuias = [clientePruebaLocal];
        clienteGuiaSeleccionado = clientePruebaLocal;
        correlativoDisponible = true;
        nombreClienteInput.disabled = false;
        numeroGuiaInput.value = String(numeroGuiaPruebaLocal);
        completarDatosCliente(clientePruebaLocal);
        document.getElementById('numeroDocumento').value = 'PRUEBA-LOCAL';
        mostrarEstadoSesionGuias('Prueba local: usa datos ficticios; no se consulta ni reserva el correlativo real.');
        return true;
      }
      if (!db) {
        if (modoPanelAdmin) {
          mostrarEstadoSesionGuias('No se pudo inicializar Supabase.', true);
          return false;
        }
        volverAlPanelAdmin();
        return false;
      }
      try {
        const { data, error } = await db.auth.getSession();
        if (error) throw error;
        if (!data.session) {
          if (modoPanelAdmin) {
            mostrarEstadoSesionGuias('La sesión administrativa ya no está activa.', true);
            return false;
          }
          volverAlPanelAdmin();
          return false;
        }

        const { data: administrador, error: permisoError } = await db
          .from('catalogo_admins')
          .select('user_id')
          .eq('user_id', data.session.user.id)
          .eq('activo', true)
          .maybeSingle();
        if (permisoError) throw permisoError;
        if (!administrador) {
          if (modoPanelAdmin) {
            mostrarEstadoSesionGuias('Esta cuenta no está autorizada para crear guías.', true);
            return false;
          }
          volverAlPanelAdmin();
          return false;
        }

        if (!modoPanelAdmin) mainGuias.hidden = false;
        return await cargarClientesGuias(data.session.access_token);
      } catch (error) {
        console.error('No se pudo verificar el acceso administrativo a las guías:', error);
        if (modoPanelAdmin) {
          mostrarEstadoSesionGuias('No se pudieron comprobar los permisos administrativos.', true);
          return false;
        }
        volverAlPanelAdmin();
        return false;
      }
    }

    formularioGuias.querySelectorAll('.clear-field').forEach(button => {
      button.addEventListener('click', () => {
        const field = document.getElementById(button.dataset.clearFor);
        if (!field) throw new Error(`No se encontró el campo ${button.dataset.clearFor}.`);
        field.value = '';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
        field.focus();
      });
    });

    nombreClienteInput.addEventListener('input', () => {
      clienteGuiaSeleccionado = null;
      completarDatosCliente(null);
      mostrarSugerenciasClientes();
    });

    nombreClienteInput.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        cerrarSugerenciasClientes();
        return;
      }
      if (event.key === 'Enter' && !sugerenciasClientes.hidden) {
        const primeraOpcion = sugerenciasClientes.querySelector('button[data-indice-cliente]');
        if (primeraOpcion) {
          event.preventDefault();
          completarDatosCliente(clientesGuias[Number(primeraOpcion.dataset.indiceCliente)]);
        }
      }
    });

    sugerenciasClientes.addEventListener('click', event => {
      const opcion = event.target.closest('button[data-indice-cliente]');
      if (opcion) completarDatosCliente(clientesGuias[Number(opcion.dataset.indiceCliente)]);
    });

    seleccionarCarpetaPdf.addEventListener('click', seleccionarCarpetaGuias);
    recuperarCarpetaPdf().then(async carpeta => {
      if (!carpeta) return;
      carpetaPdfGuias = carpeta;
      if (await pedirPermisoCarpeta(carpeta)) {
        estadoCarpetaPdf.textContent = `Ruta guardada: ${carpeta.name}`;
        textoBotonCarpetaPdf.textContent = 'Cambiar carpeta';
      } else {
        estadoCarpetaPdf.textContent = `Ruta guardada: ${carpeta.name}. Pulsa Cambiar carpeta para autorizarla nuevamente.`;
        textoBotonCarpetaPdf.textContent = 'Cambiar carpeta';
      }
    }).catch(() => {});
    if (db && !modoPruebaLocalGuias) {
      db.auth.onAuthStateChange(event => {
        if (event === 'SIGNED_OUT') volverAlPanelAdmin();
      });
    }

    function inicializarGuias() {
      if (clientesGuiasCargados) return Promise.resolve(true);
      if (inicializacionGuiasEnCurso) return inicializacionGuiasEnCurso;
      inicializacionGuiasEnCurso = inicializarSesionGuias()
        .then(resultado => {
          clientesGuiasCargados = resultado === true;
          return clientesGuiasCargados;
        })
        .finally(() => {
          inicializacionGuiasEnCurso = null;
        });
      obtenerDocumentoPlantillaGuia().catch(error => console.warn('No se pudo precargar la plantilla de guías:', error));
      return inicializacionGuiasEnCurso;
    }

    window.LimzaGuias = { initialize: inicializarGuias };
    if (!modoPanelAdmin) {
      window.addEventListener('load', inicializarGuias, { once: true });
    }

    function obtenerLineasTexto(text, maxWidth, font, fontSize) {
      const words = String(text).trim().split(/\s+/);
      const lines = [];
      let line = '';
      const agregarPalabra = word => {
        let resto = word;
        while (font.widthOfTextAtSize(resto, fontSize) > maxWidth) {
          let corte = 1;
          while (corte < resto.length && font.widthOfTextAtSize(resto.slice(0, corte + 1), fontSize) <= maxWidth) corte += 1;
          if (line) {
            lines.push(line);
            line = '';
          }
          lines.push(resto.slice(0, corte));
          resto = resto.slice(corte);
        }
        return resto;
      };
      for (const word of words) {
        const palabraAjustada = agregarPalabra(word);
        const candidate = line ? `${line} ${palabraAjustada}` : palabraAjustada;
        if (font.widthOfTextAtSize(candidate, fontSize) > maxWidth && line) {
          lines.push(line);
          line = palabraAjustada;
        } else {
          line = candidate;
        }
      }
      if (line) lines.push(line);
      return lines;
    }

    function dibujarTexto(page, text, x, y, maxWidth, font, fontSize, color, centered = false, maxLines = Infinity, agregarElipsis = true, lineHeight = fontSize + 3) {
      const lines = obtenerLineasTexto(text, maxWidth, font, fontSize);
      if (lines.length > maxLines) {
        lines.length = maxLines;
        if (agregarElipsis) {
          let lastLine = lines[maxLines - 1].replace(/\s+$/, '');
          while (lastLine && font.widthOfTextAtSize(`${lastLine}...`, fontSize) > maxWidth) {
            lastLine = lastLine.slice(0, -1).replace(/\s+$/, '');
          }
          lines[maxLines - 1] = `${lastLine}...`;
        }
      }
      lines.forEach((content, index) => {
        const lineX = centered ? x + (maxWidth - font.widthOfTextAtSize(content, fontSize)) / 2 : x;
        page.drawText(content, { x: lineX, y: y - index * lineHeight, size: fontSize, font, color });
      });
      return lines.length * lineHeight;
    }

    function dibujarGuia(page, guia, position, fonts, colors, plantilla) {
      const { x, y, width, height } = position;
      const numeroGuiaVisible = guia.numeroGuia.replace(/^gu[ií]a\s*[-:#]?\s*/i, '');
      page.drawPage(plantilla, { x, y, width, height });

      const dibujarValor = (value, left, baseline, maxWidth, font, fontSize, maxLines) => {
        dibujarTexto(page, value, left, baseline, maxWidth, font, fontSize, colors.text, false, maxLines);
      };
      const dibujarNombreVendedor = (value, left, baseline, maxWidth) => {
        const maxLines = 2;
        let fontSize = 12;
        let lines = obtenerLineasTexto(value, maxWidth, fonts.regular, fontSize);
        while (lines.length > maxLines && fontSize > 0.5) {
          fontSize = Math.max(0.5, fontSize - 0.5);
          lines = obtenerLineasTexto(value, maxWidth, fonts.regular, fontSize);
        }
        if (lines.length > maxLines) {
          throw new Error('El nombre del vendedor es demasiado largo para el espacio de la guía.');
        }
        dibujarTexto(page, value, left, baseline, maxWidth, fonts.regular, fontSize, colors.text, false, maxLines, false, fontSize + 1);
      };

      page.drawRectangle({ x: x + 58, y: y + 295, width: 154, height: 33, color: colors.paper });
      dibujarTexto(page, `GUÍA: ${numeroGuiaVisible}`, x, y + 300.04, width, fonts.bold, 24, colors.orange, true, 1);
      page.drawRectangle({ x: x + 40, y: y + 4, width: 190, height: 64, color: colors.paper });
      const etiquetaBultos = guia.numeroBultos === 1 ? 'BULTO' : 'BULTOS';
      dibujarTexto(page, `${etiquetaBultos} (${guia.numeroBultos})`, x, y + 53, width, fonts.bold, 14, colors.text, true, 1);
      dibujarTexto(page, `${guia.bulto}/${guia.numeroBultos}`, x, y + 16.54, width, fonts.bold, 32, colors.orange, true, 1);

      let tamanoNombreCliente = 12;
      while (tamanoNombreCliente > 7 && fonts.regular.widthOfTextAtSize(guia.nombreCliente, tamanoNombreCliente) > 238) {
        tamanoNombreCliente -= 0.5;
      }
      page.drawText(guia.nombreCliente, {
        x: x + 15.77,
        y: y + 250,
        size: tamanoNombreCliente,
        font: fonts.regular,
        color: colors.text
      });
      dibujarNombreVendedor(guia.nombreVendedor, x + 141, y + 176.04, 112);
      dibujarValor(guia.telefonoCliente, x + 15.77, y + 213.07, 112, fonts.regular, 12, 1);
      dibujarValor(guia.telefonoVendedor, x + 141, y + 213.02, 112, fonts.regular, 12, 1);
      dibujarValor(guia.numeroDocumento, x + 15.77, y + 176.04, 112, fonts.regular, 12, 1);
      dibujarValor(guia.direccionCliente, x + 15.77, y + 135.53, 234, fonts.regular, 12, 5);
    }

    function dibujarResumenRespaldo(page, guia, fonts, colors) {
      const margin = 42;
      const contentWidth = 612 - margin * 2;
      const innerX = margin + 24;
      const innerWidth = contentWidth - 48;
      const sectionGap = 18;
      const verticalOffset = 25;

      page.drawRectangle({
        x: margin,
        y: margin,
        width: contentWidth,
        height: 792 - margin * 2,
        borderColor: colors.border,
        borderWidth: 1.2
      });
      dibujarTexto(page, 'LIMZA GROUP C.A. | 0414-4238533', innerX, 710, innerWidth, fonts.bold, 12, colors.text, true);
      dibujarTexto(page, 'COPIA DE RESPALDO', innerX, 660, innerWidth, fonts.bold, 22, colors.text, true);
      page.drawLine({
        start: { x: innerX, y: 660 - verticalOffset },
        end: { x: innerX + innerWidth, y: 660 - verticalOffset },
        thickness: 1.2,
        color: colors.border
      });

      const columnGap = 28;
      const columnWidth = (innerWidth - columnGap) / 2;
      const summaryRows = [
        [
          { label: 'Guía', value: guia.numeroGuia, size: 17 },
          { label: 'Documento', value: guia.numeroDocumento, size: 17 }
        ],
        [
          { label: 'Cliente', value: guia.nombreCliente },
          { label: 'Vendedor', value: guia.nombreVendedor }
        ],
        [
          { label: 'Teléfono cliente', value: guia.telefonoCliente },
          { label: 'Teléfono vendedor', value: guia.telefonoVendedor }
        ],
        [{ label: 'Dirección cliente', value: guia.direccionCliente, size: 15 }]
      ];
      const fieldsForRow = (left, right = null) => right ? [
        { x: innerX, width: columnWidth, ...left },
        { x: innerX + columnWidth + columnGap, width: columnWidth, ...right }
      ] : [{ x: innerX, width: innerWidth, ...left }];
      const measureTextHeight = (text, width, font, fontSize) => {
        const words = String(text).trim().split(/\s+/);
        let line = '';
        let lineCount = 0;
        for (const word of words) {
          const candidate = line ? `${line} ${word}` : word;
          if (font.widthOfTextAtSize(candidate, fontSize) > width && line) {
            lineCount += 1;
            line = word;
          } else {
            line = candidate;
          }
        }
        if (line) lineCount += 1;
        return lineCount * (fontSize + 3);
      };
      const rowHeights = summaryRows.map(([left, right]) =>
        Math.max(...fieldsForRow(left, right).map(field =>
          21 + measureTextHeight(field.value, field.width, fonts.regular, field.size || 16)
        ))
      );
      const detailsTop = 642 - verticalOffset;
      const detailsBottom = 222 - verticalOffset;
      const detailsHeight = rowHeights.reduce((total, rowHeight) =>
        total + rowHeight + 14 + sectionGap, 0
      );
      let cursorY = detailsTop - (detailsTop - detailsBottom - detailsHeight) / 2;
      const drawSummaryRow = (left, right = null, drawSeparator = true) => {
        const fields = fieldsForRow(left, right);
        let rowHeight = 0;
        for (const field of fields) {
          page.drawText(field.label.toUpperCase(), {
            x: field.x,
            y: cursorY,
            size: 10,
            font: fonts.bold,
            color: colors.muted
          });
          const valueHeight = dibujarTexto(
            page,
            field.value,
            field.x,
            cursorY - 21,
            field.width,
            fonts.regular,
            field.size || 16,
            colors.text
          );
          rowHeight = Math.max(rowHeight, 21 + valueHeight);
        }
        const separatorY = cursorY - rowHeight - 14;
        if (drawSeparator) {
          page.drawLine({
            start: { x: innerX, y: separatorY },
            end: { x: innerX + innerWidth, y: separatorY },
            thickness: 0.6,
            color: colors.border
          });
        }
        cursorY = separatorY - sectionGap;
      };

      summaryRows.forEach(([left, right], index) => {
        drawSummaryRow(left, right, index < summaryRows.length - 1);
      });

      page.drawLine({
        start: { x: innerX, y: 202 - verticalOffset },
        end: { x: innerX + innerWidth, y: 202 - verticalOffset },
        thickness: 1.2,
        color: colors.border
      });
      const etiquetaTotalBultos = guia.numeroBultos === 1 ? 'TOTAL DE BULTO' : 'TOTAL DE BULTOS';
      dibujarTexto(page, etiquetaTotalBultos, innerX, 174 - verticalOffset, innerWidth, fonts.bold, 13, colors.text, true);
      dibujarTexto(page, String(guia.numeroBultos), innerX, 118 - verticalOffset, innerWidth, fonts.bold, 38, colors.text, true);
    }

    function obtenerDocumentoPlantillaGuia() {
      if (!plantillaGuiaDocumentoPromise) {
        plantillaGuiaDocumentoPromise = (async () => {
          const respuesta = await fetch(URL_PLANTILLA_GUIA, { cache: 'no-cache' });
          if (!respuesta.ok) throw new Error(`No se pudo cargar la plantilla de guías (${respuesta.status}).`);
          return PDFLib.PDFDocument.load(await respuesta.arrayBuffer());
        })().catch(error => {
          plantillaGuiaDocumentoPromise = null;
          throw error;
        });
      }
      return plantillaGuiaDocumentoPromise;
    }

    async function cargarPlantillaGuia(pdf) {
      const documentoPlantilla = await obtenerDocumentoPlantillaGuia();
      const [plantilla] = await pdf.embedPages(
        [documentoPlantilla.getPage(0)],
        [{ left: 30, bottom: 402, right: 300, top: 762 }]
      );
      return plantilla;
    }

    async function generarPdfGuias(guia) {
      if (!window.PDFLib?.PDFDocument) throw new Error(pdfError);
      const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
      const pdf = await PDFDocument.create();
      pdf.setTitle(`Guias ${guia.numeroGuia}`);
      const fonts = {
        regular: await pdf.embedFont(StandardFonts.Helvetica),
        bold: await pdf.embedFont(StandardFonts.HelveticaBold)
      };
      const negro = rgb(0, 0, 0);
      const colors = {
        text: negro,
        muted: rgb(112 / 255, 112 / 255, 112 / 255),
        border: negro,
        orange: rgb(249 / 255, 115 / 255, 22 / 255),
        paper: rgb(1, 1, 1)
      };
      const plantilla = await cargarPlantillaGuia(pdf);
      const margin = 30;
      const gap = 12;
      const cardWidth = (612 - margin * 2 - gap) / 2;
      const cardHeight = (792 - margin * 2 - gap) / 2;
      const positions = [
        { x: margin, y: margin + cardHeight + gap, width: cardWidth, height: cardHeight },
        { x: margin + cardWidth + gap, y: margin + cardHeight + gap, width: cardWidth, height: cardHeight },
        { x: margin, y: margin, width: cardWidth, height: cardHeight },
        { x: margin + cardWidth + gap, y: margin, width: cardWidth, height: cardHeight }
      ];
      for (let start = 1; start <= guia.numeroBultos; start += positions.length) {
        const page = pdf.addPage([612, 792]);
        const end = Math.min(start + positions.length - 1, guia.numeroBultos);
        for (let bulto = start; bulto <= end; bulto += 1) {
          dibujarGuia(page, { ...guia, bulto }, positions[bulto - start], fonts, colors, plantilla);
        }
      }
      dibujarResumenRespaldo(pdf.addPage([612, 792]), guia, fonts, colors);
      return pdf.save();
    }

    formularioGuias.addEventListener('submit', async event => {
      event.preventDefault();
      if (!correlativoDisponible) {
        estadoGuias.textContent = 'No se pudo cargar el correlativo de las guías. Recarga la página e inténtalo de nuevo.';
        estadoGuias.className = 'status-message mt-3 mb-1 error';
        return;
      }

      if (!modoPruebaLocalGuias && (!db || !clientesGuias.length || nombreClienteInput.disabled)) {
        mostrarEstadoSesionGuias('Inicia sesión en el panel de administración para cargar y seleccionar un cliente antes de generar la guía.', true);
        return;
      }
      if (!modoPruebaLocalGuias && !clienteGuiaSeleccionado) {
        estadoGuias.textContent = 'Busca y selecciona un cliente de la lista para completar sus datos.';
        estadoGuias.className = 'status-message mt-3 mb-1 error';
        nombreClienteInput.focus();
        return;
      }
      if (!formularioGuias.reportValidity()) return;
      const datos = new FormData(formularioGuias);
      const guia = {
        nombreCliente: String(datos.get('nombreCliente')).trim(),
        nombreVendedor: String(datos.get('nombreVendedor')).trim(),
        direccionCliente: String(datos.get('direccionCliente')).trim(),
        telefonoCliente: String(datos.get('telefonoCliente')).trim(),
        telefonoVendedor: String(datos.get('telefonoVendedor')).trim(),
        numeroDocumento: String(datos.get('numeroDocumento')).trim(),
        numeroGuia: String(datos.get('numeroGuia')).trim(),
        numeroBultos: Number(datos.get('numeroBultos'))
      };
      if (!guia.nombreCliente || !guia.nombreVendedor || !guia.direccionCliente ||
          !guia.telefonoCliente || !guia.telefonoVendedor || !guia.numeroDocumento || !guia.numeroGuia ||
          !Number.isInteger(guia.numeroBultos) || guia.numeroBultos < 1 || guia.numeroBultos > 999) {
        estadoGuias.textContent = 'Revisa los datos ingresados y el número de bultos.';
        estadoGuias.className = 'status-message mt-3 mb-1 error';
        return;
      }
      const nombreArchivoSugerido = crearNombreArchivoGuia(guia);
      let archivoElegido = null;
      let escrituraArchivo = null;
      if (!modoPruebaLocalGuias && !carpetaPdfGuias && window.showSaveFilePicker) {
        try {
          archivoElegido = await window.showSaveFilePicker({
            suggestedName: nombreArchivoSugerido,
            types: [{ description: 'Archivo PDF', accept: { 'application/pdf': ['.pdf'] } }]
          });
        } catch (error) {
          if (error.name === 'AbortError') {
            estadoGuias.textContent = 'Guardado cancelado; no se generó la guía.';
            estadoGuias.className = 'status-message mt-3 mb-1';
            return;
          }
          console.error('No se pudo abrir el selector de ubicación del PDF:', error);
          estadoGuias.textContent = 'No se pudo elegir dónde guardar el PDF. Inténtalo nuevamente o selecciona una carpeta.';
          estadoGuias.className = 'status-message mt-3 mb-1 error';
          return;
        }
      }
      if (archivoElegido) {
        try {
          escrituraArchivo = await archivoElegido.createWritable();
        } catch (error) {
          console.error('No se pudo preparar el archivo seleccionado para escritura:', error);
          estadoGuias.textContent = 'El navegador no permitió preparar el archivo para guardar el PDF. Selecciona otra ubicación o carpeta.';
          estadoGuias.className = 'status-message mt-3 mb-1 error';
          return;
        }
      }

      botonGenerarGuias.disabled = true;
      botonGenerarGuias.innerHTML = '<i class="bi bi-hourglass-split me-2" aria-hidden="true"></i>Creando PDF…';
      estadoGuias.textContent = 'Creando PDF…';
      estadoGuias.className = 'status-message mt-3 mb-1';
      let numeroReservado = null;
      try {
        if (modoPruebaLocalGuias) {
          numeroReservado = numeroGuiaPruebaLocal;
        } else {
          try {
            numeroReservado = await solicitarCorrelativoGuia('reservarCorrelativoGuia', await obtenerTokenAdminGuias());
          } catch (error) {
            throw new Error(`No se pudo reservar el correlativo compartido: ${error.message}`);
          }
        }
        guia.numeroGuia = String(numeroReservado);
        numeroGuiaInput.value = String(numeroReservado);
        const nombreArchivo = crearNombreArchivoGuia(guia);
        const bytes = await generarPdfGuias(guia);
        const numeroGenerado = Number(guia.numeroGuia);
        const siguienteNumero = numeroGenerado + 1;
        if (!Number.isSafeInteger(siguienteNumero)) {
          throw new Error('El correlativo de las guías alcanzó el límite permitido.');
        }

        const blob = new Blob([bytes], { type: 'application/pdf' });
        let mensajeGuardado;
        if (archivoElegido) {
          try {
            await escrituraArchivo.write(blob);
            await escrituraArchivo.close();
            escrituraArchivo = null;
          } catch (error) {
            throw new Error(`No se pudo guardar el PDF en el archivo seleccionado: ${error.message}`);
          }
          mensajeGuardado = modoPruebaLocalGuias
            ? 'PDF de prueba local guardado correctamente.'
            : 'PDF guardado correctamente.';
        } else if (carpetaPdfGuias) {
          const guardadoEnCarpeta = await guardarPdfEnCarpeta(blob, nombreArchivo);
          if (!guardadoEnCarpeta) {
            throw new Error('No se pudo guardar el PDF en la carpeta elegida. Autoriza nuevamente o selecciona otra carpeta.');
          }
          mensajeGuardado = modoPruebaLocalGuias
            ? `PDF de prueba local guardado en ${carpetaPdfGuias.name}.`
            : `PDF guardado en ${carpetaPdfGuias.name}.`;
        } else {
          const url = URL.createObjectURL(blob);
          const enlace = document.createElement('a');
          enlace.href = url;
          enlace.download = nombreArchivo;
          document.body.appendChild(enlace);
          enlace.click();
          enlace.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          mensajeGuardado = 'PDF descargado correctamente.';
        }

        numeroGuiaInput.value = String(siguienteNumero);
        estadoGuias.textContent = mensajeGuardado;
        estadoGuias.className = 'status-message mt-3 mb-1 success';
      } catch (error) {
        console.error('Error al generar las guías de envío:', error);
        if (escrituraArchivo) {
          try {
            await escrituraArchivo.abort();
          } catch (errorAborto) {
            console.error('No se pudo descartar la escritura incompleta del PDF:', errorAborto);
          }
          escrituraArchivo = null;
        }
        const mensajeError = error instanceof Error ? error.message : pdfError;
        const avisoCorrelativo = numeroReservado === null
          ? ''
          : ` El correlativo ${numeroReservado} quedó reservado; no lo reutilices.`;
        estadoGuias.textContent = `${mensajeError}${avisoCorrelativo}`;
        estadoGuias.className = 'status-message mt-3 mb-1 error';
      } finally {
        botonGenerarGuias.disabled = false;
        botonGenerarGuias.innerHTML = '<i class="bi bi-file-earmark-pdf me-2" aria-hidden="true"></i>Generar guías';
      }
    });
  