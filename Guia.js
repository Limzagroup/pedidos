const ID_HOJA_CLIENTES = "1hk5ioEV2_DNMSmJddyRmlcdjC2aJ0Eudg1dKfeDOp20";
const HOJA_CLIENTES = "CLIENTES";
const SUPABASE_AUTH_URL = "https://wqhjhkgavksibxfalnmo.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable__2SDVvC5aLV-fnTDl7dA8g_vdVjI82J";
const CLAVE_CORRELATIVO_GUIA = "limzagroup_correlativo_guia";
const NUMERO_GUIA_INICIAL = 542;

function doPost(e) {
  let datos;
  try {
    datos = JSON.parse(e && e.postData ? e.postData.contents : "{}");
    let resultado;
    if (datos.action === "obtenerClientes") {
      resultado = { clientes: obtenerClientesGuias(datos.accessToken) };
    } else if (datos.action === "obtenerCorrelativoGuia") {
      resultado = { correlativo: obtenerCorrelativoGuia(datos.accessToken) };
    } else if (datos.action === "reservarCorrelativoGuia") {
      resultado = { correlativo: reservarCorrelativoGuia(datos.accessToken) };
    } else {
      throw new Error("Acción de guías no reconocida.");
    }

    return ContentService.createTextOutput(JSON.stringify({ exito: true, ...resultado }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (error) {
    Logger.log("Error al procesar solicitud de guías: " + error.toString());
    const mensaje = datos && datos.action === "obtenerClientes"
      ? "No se pudieron cargar los clientes. Comprueba que tu sesión administrativa siga activa e inténtalo de nuevo."
      : datos && datos.action === "obtenerCorrelativoGuia"
        ? "No se pudo consultar el correlativo compartido. Comprueba tu sesión administrativa e inténtalo de nuevo."
        : datos && datos.action === "reservarCorrelativoGuia"
          ? "No se pudo reservar el correlativo compartido. Comprueba tu sesión administrativa e inténtalo de nuevo."
          : "No se pudo completar la solicitud de guías. Comprueba tu sesión administrativa e inténtalo de nuevo.";
    return ContentService.createTextOutput(JSON.stringify({ exito: false, mensaje }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function obtenerCorrelativoGuia(accessToken) {
  verificarTokenAdminSupabase(accessToken);
  const propiedades = PropertiesService.getScriptProperties();
  const guardado = Number(propiedades.getProperty(CLAVE_CORRELATIVO_GUIA));
  return Number.isSafeInteger(guardado) && guardado >= NUMERO_GUIA_INICIAL
    ? guardado
    : NUMERO_GUIA_INICIAL;
}

function reservarCorrelativoGuia(accessToken) {
  verificarTokenAdminSupabase(accessToken);
  const bloqueo = LockService.getScriptLock();
  bloqueo.waitLock(10000);
  try {
    const propiedades = PropertiesService.getScriptProperties();
    const guardado = Number(propiedades.getProperty(CLAVE_CORRELATIVO_GUIA));
    const siguiente = Number.isSafeInteger(guardado) && guardado >= NUMERO_GUIA_INICIAL
      ? guardado
      : NUMERO_GUIA_INICIAL;
    propiedades.setProperty(CLAVE_CORRELATIVO_GUIA, String(siguiente + 1));
    return siguiente;
  } finally {
    bloqueo.releaseLock();
  }
}

function obtenerClientesGuias(accessToken) {
  verificarTokenAdminSupabase(accessToken);
  const hoja = SpreadsheetApp.openById(ID_HOJA_CLIENTES).getSheetByName(HOJA_CLIENTES);
  if (!hoja) {
    throw new Error("No se encontró la pestaña CLIENTES.");
  }

  const ultimaFila = hoja.getLastRow();
  const ultimaColumna = hoja.getLastColumn();
  if (ultimaFila < 2 || ultimaColumna === 0) return [];

  const encabezados = hoja.getRange(1, 1, 1, ultimaColumna).getDisplayValues()[0]
    .map(valor => String(valor || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim());
  const encontrarColumna = alias => encabezados.findIndex(encabezado => alias.includes(encabezado));
  const columnas = {
    nombre: encontrarColumna(["nombre", "nombre cliente", "cliente", "razon social"]),
    telefonoCliente: encontrarColumna(["telefono cliente", "telefono"]),
    rif: encontrarColumna(["rif", "documento", "cedula"]),
    direccionCliente: encontrarColumna(["direccion de entrega", "direccion", "direccion cliente"]),
    nombreVendedor: encontrarColumna(["nombre vendedor", "vendedor", "asesor", "nombre de vendedor"]),
    telefonoVendedor: encontrarColumna(["telefono vendedor", "tel vendedor", "telefono asesor"])
  };
  const porPosicionPredeterminado = {
    nombre: 0,
    telefonoCliente: 1,
    rif: 2,
    direccionCliente: 4,
    nombreVendedor: 5,
    telefonoVendedor: 6
  };
  Object.keys(columnas).forEach(campo => {
    if (columnas[campo] < 0) columnas[campo] = porPosicionPredeterminado[campo];
  });

  return hoja.getRange(2, 1, ultimaFila - 1, ultimaColumna).getDisplayValues()
    .filter(fila => String(fila[columnas.nombre] || "").trim())
    .map(fila => ({
      nombre: String(fila[columnas.nombre] || "").trim(),
      telefonoCliente: String(fila[columnas.telefonoCliente] || "").trim(),
      rif: String(fila[columnas.rif] || "").trim(),
      direccionCliente: String(fila[columnas.direccionCliente] || "").trim(),
      nombreVendedor: String(fila[columnas.nombreVendedor] || "").trim(),
      telefonoVendedor: String(fila[columnas.telefonoVendedor] || "").trim()
    }));
}

function verificarTokenAdminSupabase(accessToken) {
  const token = String(accessToken || "").trim();
  if (!token || token.length > 10000) {
    throw new Error("Inicia sesión con una cuenta autorizada del panel antes de crear guías.");
  }

  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: "Bearer " + token
  };
  const respuestaUsuario = UrlFetchApp.fetch(SUPABASE_AUTH_URL + "/auth/v1/user", {
    method: "get",
    headers,
    muteHttpExceptions: true
  });
  if (respuestaUsuario.getResponseCode() !== 200) {
    throw new Error("La sesión administrativa no es válida o ya venció.");
  }

  let usuario;
  try {
    usuario = JSON.parse(respuestaUsuario.getContentText());
  } catch (error) {
    throw new Error("Supabase devolvió una respuesta de sesión inválida.");
  }
  const userId = String(usuario && usuario.id || "").trim();
  if (!userId) {
    throw new Error("Supabase no devolvió una cuenta válida.");
  }

  const urlAdmins = SUPABASE_AUTH_URL + "/rest/v1/catalogo_admins?select=user_id&user_id=eq." +
    encodeURIComponent(userId) + "&activo=eq.true";
  const respuestaAdmin = UrlFetchApp.fetch(urlAdmins, {
    method: "get",
    headers,
    muteHttpExceptions: true
  });
  if (respuestaAdmin.getResponseCode() !== 200) {
    throw new Error("No se pudieron comprobar los permisos administrativos en Supabase.");
  }

  let administradores;
  try {
    administradores = JSON.parse(respuestaAdmin.getContentText());
  } catch (error) {
    throw new Error("Supabase devolvió una respuesta de permisos inválida.");
  }
  if (!Array.isArray(administradores) ||
      !administradores.some(registro => registro && String(registro.user_id || "") === userId)) {
    throw new Error("Esta cuenta no está autorizada para crear guías.");
  }
}
