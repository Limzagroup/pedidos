window.LIMZA_CONFIG = {
  SUPABASE_URL: "https://wqhjhkgavksibxfalnmo.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable__2SDVvC5aLV-fnTDl7dA8g_vdVjI82J",
  EMAILJS_PUBLIC_KEY: "PEGA_AQUI_TU_EMAILJS_PUBLIC_KEY",
  EMAILJS_SERVICE_ID: "PEGA_AQUI_TU_EMAILJS_SERVICE_ID",
  EMAILJS_TEMPLATE_ID: "PEGA_AQUI_TU_EMAILJS_TEMPLATE_ID",
  CORREO_NOTIFICACION: "limzagroup0@gmail.com",
  APPS_SCRIPT_CORREO_URL: "https://script.google.com/macros/s/AKfycbymsUX_D5hcrzKp7xPGkImtwVaaGaKwazL2Q3oHTp3Ey8U2bqLRnAdjiTA-CKY751qyXw/exec"
};

(() => {
  const cfg = window.LIMZA_CONFIG;
  const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  if (window.emailjs && cfg.EMAILJS_PUBLIC_KEY && !cfg.EMAILJS_PUBLIC_KEY.startsWith("PEGA_")) {
    window.emailjs.init(cfg.EMAILJS_PUBLIC_KEY);
  }

  function normalizarNombre(texto) {
    return String(texto || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  }

  function adaptarProducto(row, indice) {
    let nombre = String(row.producto || "").trim();
    let empaque = "";

    // Separa el empaque entre paréntesis en CEBRA para mantener los círculos de color y botones de presentación
    if (String(row.lista || "").toUpperCase() === "CEBRA") {
      const match = nombre.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
      if (match) {
        nombre = match[1].trim();
        empaque = match[2].trim();
      }
    }

    return {
      _orden: Number.isFinite(Number(row.id)) ? Number(row.id) : indice,
      id: String(row.codigo),
      codigo: String(row.codigo),
      lista: String(row.lista || "MULTIMARCAS").toUpperCase(),
      nombre,
      empaque,
      precio: Number(row.precio_venta || 0),
      categoria: String(row.marca || "General").trim(),
      subcategoria: row.subcategoria === "GENERAL" ? "" : String(row.subcategoria || "").trim(),
      imagen: String(row.imagen || "").trim(),
      disponible: String(row.publicacion || "").trim().toUpperCase() === "SI"
    };
  }

  function ordenarCatalogoComoLista(productos) {
    return [...productos].sort((a, b) => {
      // 1. Mantener MULTIMARCAS primero y CEBRA después
      const esCebraA = a.lista === "CEBRA" ? 1 : 0;
      const esCebraB = b.lista === "CEBRA" ? 1 : 0;
      if (esCebraA !== esCebraB) return esCebraA - esCebraB;

      // 2. Dentro de CEBRA, agrupar por subcategoría (ej. Pinturas separadas de Herramientas)
      if (esCebraA === 1) {
        const subA = normalizarNombre(a.subcategoria || "zzz");
        const subB = normalizarNombre(b.subcategoria || "zzz");
        if (subA !== subB) return subA.localeCompare(subB, "es");
      }

      // 3. Respetar el orden original en que fueron cargados en la tabla
      return a._orden - b._orden;
    });
  }

  window.LimzaDB = {
    client: db,
    async obtenerCatalogo() {
      const { data, error } = await db
        .from("catalogo")
        .select("*");
      if (error) throw new Error("No se pudo leer el catálogo desde Supabase: " + error.message);
      const adaptados = (data || []).map((row, idx) => adaptarProducto(row, idx));
      return ordenarCatalogoComoLista(adaptados);
    },
    async validarVendedor(nombreBuscado) {
      const objetivo = normalizarNombre(nombreBuscado);
      if (!objetivo) return { registrado: false, correo: "" };
      const { data, error } = await db
        .from("vendedores")
        .select("vendedor, correo, estatus");
      if (error) throw new Error("Error al consultar vendedores: " + error.message);

      const encontrado = (data || []).find(
        (v) =>
          normalizarNombre(v.vendedor) === objetivo &&
          String(v.estatus || "ACTIVO").trim().toUpperCase() === "ACTIVO"
      );

      if (!encontrado) return { registrado: false, correo: "" };
      const correo = String(encontrado.correo || "").trim().toLowerCase();
      const correoValido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) ? correo : "";
      return { registrado: true, correo: correoValido, nombreOficial: encontrado.vendedor };
    },
    async guardarPedido(payload) {
      const { data, error } = await db
        .from("pedidos")
        .insert([{
          vendedor: payload.vendedor,
          cliente: payload.cliente,
          zona: payload.zona || "",
          rif: payload.rif || "N/A",
          comentario: payload.comentario || "",
          detalle_productos: payload.resumenTexto,
          total_dolares: Number(payload.totalDolares),
          estado: "Pendiente"
        }])
        .select("id")
        .single();
      if (error) throw new Error("No se pudo guardar el pedido en Supabase: " + error.message);
      const correlativo = "ORD-" + String(data.id).padStart(4, "0");
      return { correlativo };
    },
    async obtenerTasaUsdt() {
      const { data, error } = await db
        .from("configuracion")
        .select("valor, actualizado_at")
        .eq("clave", "tasa_usdt")
        .single();
      if (error) throw new Error("No se pudo leer la tasa USDT: " + error.message);
      const tasa = Number(String(data.valor).replace(",", "."));
      if (!Number.isFinite(tasa) || tasa <= 0) throw new Error("Tasa USDT inválida.");
      return { tasa, actualizadoAt: data.actualizado_at };
    }
  };
})();
