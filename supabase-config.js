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

    const numOrden = Number(row.orden);
    const stockActual = row.stock_actual == null ? null : Number(row.stock_actual);
    const stockMinimo = row.stock_minimo == null ? null : Number(row.stock_minimo);
    return {
      _orden: Number.isFinite(numOrden) && numOrden > 0 ? numOrden : (Number.isFinite(Number(row.id)) ? Number(row.id) : indice),
      id: String(row.codigo),
      codigo: String(row.codigo),
      lista: String(row.lista || "MULTIMARCAS").toUpperCase(),
      nombre,
      empaque,
      precio: Number(row.precio_venta || 0),
      categoria: String(row.marca || "General").trim(),
      subcategoria: row.subcategoria === "GENERAL" ? "" : String(row.subcategoria || "").trim(),
      imagen: String(row.imagen || "").trim(),
      stockActual: Number.isInteger(stockActual) && stockActual >= 0 ? stockActual : null,
      stockMinimo: Number.isInteger(stockMinimo) && stockMinimo >= 0 ? stockMinimo : null,
      disponible: String(row.publicacion || "").trim().toUpperCase() === "SI"
    };
  }

  window.LimzaDB = {
    client: db,
    async obtenerCatalogo() {
      const { data, error } = await db
        .from("catalogo")
        .select("*")
        .order("orden", { ascending: true, nullsFirst: false });
      if (error) throw new Error("No se pudo leer el catálogo desde Supabase: " + error.message);
      const adaptados = (data || []).map((row, idx) => adaptarProducto(row, idx));
      return adaptados.sort((a, b) => a._orden - b._orden);
    },
    async validarVendedor(nombreBuscado) {
      const url = cfg.APPS_SCRIPT_CORREO_URL;
      if (!String(nombreBuscado || "").trim()) return { registrado: false };
      if (!url || url.startsWith("PEGA_")) {
        throw new Error("Error al consultar vendedores: no se pudo conectar con el servicio.");
      }

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({
            action: "validarVendedor",
            vendedor: String(nombreBuscado)
          })
        });
        const result = await response.json();
        if (!response.ok || !result || result.exito !== true || typeof result.registrado !== "boolean") {
          throw new Error(result && result.mensaje ? result.mensaje : "respuesta inválida");
        }
        return { registrado: result.registrado };
      } catch (error) {
        throw new Error("Error al consultar vendedores: " + error.message);
      }
    },
    async guardarPedido(payload) {
      const { data, error } = await db.rpc("crear_pedido_con_items", {
        p_vendedor: payload.vendedor,
        p_cliente: payload.cliente,
        p_zona: payload.zona || "",
        p_rif: payload.rif || "N/A",
        p_comentario: payload.comentario || "",
        p_items: (payload.itemsDetalle || []).map(item => ({
          codigo: item.codigo,
          cantidad: item.cantidad
        }))
      });
      if (error) throw new Error("No se pudo guardar el pedido en Supabase: " + error.message);
      if (!data || !data.correlativo || !Array.isArray(data.itemsDetalle)) {
        throw new Error("Supabase devolvió una respuesta incompleta al crear el pedido.");
      }
      return data;
    },
    async obtenerPedidosInventario(limite = 50) {
      const cantidad = Math.max(1, Math.min(100, Math.floor(Number(limite) || 50)));
      const { data: pedidos, error: pedidosError } = await db
        .from("pedidos")
        .select("id, vendedor, cliente, zona, rif, comentario, detalle_productos, total_dolares, estado, estado_inventario")
        .order("id", { ascending: false })
        .limit(cantidad);
      if (pedidosError) throw new Error("No se pudieron cargar los pedidos: " + pedidosError.message);
      if (!pedidos || !pedidos.length) return [];

      const ids = pedidos.map(pedido => pedido.id);
      const { data: lineas, error: lineasError } = await db
        .from("pedido_items")
        .select("id, pedido_id, codigo, nombre, categoria, empaque, cantidad_pedida, precio_unitario, cantidad_confirmada, cantidad_backorder")
        .in("pedido_id", ids);
      if (lineasError) throw new Error("No se pudieron cargar las líneas de pedido: " + lineasError.message);

      return pedidos.map(pedido => ({
        ...pedido,
        items: (lineas || []).filter(item => String(item.pedido_id) === String(pedido.id))
      })).filter(pedido => pedido.items.length > 0);
    },
    async obtenerBackorders() {
      const { data, error } = await db.rpc("obtener_backorders_admin");
      if (error) throw new Error("No se pudieron cargar los backorders: " + error.message);
      if (!Array.isArray(data)) throw new Error("Supabase devolvió una lista de backorders inválida.");
      return data;
    },
    async obtenerIdsPedidosInventario(limite = 500) {
      const cantidad = Math.max(1, Math.min(1000, Math.floor(Number(limite) || 500)));
      const { data: pedidos, error: pedidosError } = await db
        .from("pedidos")
        .select("id")
        .eq("estado_inventario", "Pendiente")
        .order("id", { ascending: false })
        .limit(cantidad);
      if (pedidosError) throw new Error("No se pudieron comprobar los pedidos nuevos: " + pedidosError.message);
      if (!pedidos || !pedidos.length) return [];

      const ids = pedidos.map(pedido => pedido.id);
      const { data: lineas, error: lineasError } = await db
        .from("pedido_items")
        .select("pedido_id")
        .in("pedido_id", ids);
      if (lineasError) throw new Error("No se pudieron comprobar las líneas de los pedidos nuevos: " + lineasError.message);

      const idsConLineas = new Set((lineas || []).map(linea => String(linea.pedido_id)));
      return ids.map(String).filter(id => idsConLineas.has(id));
    },
    async obtenerIdsPedidosLeidos(pedidoIds) {
      const ids = [...new Set((pedidoIds || []).map(id => String(id).trim()).filter(Boolean))];
      if (!ids.length) return [];
      const { data, error } = await db
        .from("pedidos_notificaciones_leidas")
        .select("pedido_id")
        .in("pedido_id", ids);
      if (error) throw new Error("No se pudieron consultar las notificaciones leídas: " + error.message);
      return (data || []).map(row => String(row.pedido_id));
    },
    async marcarPedidosLeidos(pedidoIds) {
      const ids = [...new Set((pedidoIds || []).map(id => String(id).trim()).filter(Boolean))];
      if (!ids.length) return;
      const { error } = await db
        .from("pedidos_notificaciones_leidas")
        .upsert(
          ids.map(pedido_id => ({ pedido_id })),
          { onConflict: "pedido_id", ignoreDuplicates: true }
        );
      if (error) throw new Error("No se pudieron marcar los pedidos como leídos: " + error.message);
    },
    async obtenerMovimientosInventario(limite = 30) {
      const cantidad = Math.max(1, Math.min(100, Math.floor(Number(limite) || 30)));
      const { data, error } = await db
        .from("movimientos_inventario")
        .select("id, codigo, tipo, cantidad_delta, stock_resultante, pedido_id, nota, creado_at")
        .order("creado_at", { ascending: false })
        .limit(cantidad);
      if (error) throw new Error("No se pudo cargar el historial de inventario: " + error.message);
      return data || [];
    },
    async registrarMovimientoInventario(codigo, cantidadDelta, nota) {
      const { data, error } = await db.rpc("registrar_movimiento_inventario", {
        p_codigo: codigo,
        p_cantidad_delta: cantidadDelta,
        p_nota: nota
      });
      if (error) throw new Error("No se pudo registrar el movimiento de inventario: " + error.message);
      return data;
    },
    async actualizarStockMinimo(codigo, stockMinimo) {
      const { data, error } = await db.rpc("actualizar_stock_minimo", {
        p_codigo: codigo,
        p_stock_minimo: stockMinimo
      });
      if (error) throw new Error("No se pudo actualizar el stock mínimo: " + error.message);
      return data;
    },
    async confirmarPedidoInventarioConDecisiones(pedidoId, decisiones) {
      const { data, error } = await db.rpc("confirmar_pedido_inventario_con_decisiones", {
        p_pedido_id: String(pedidoId),
        p_decisiones: decisiones.map(decision => ({
          item_id: String(decision.itemId),
          aceptar_backorder: Boolean(decision.aceptarBackorder)
        }))
      });
      if (error) throw new Error("No se pudo confirmar el pedido: " + error.message);
      return data;
    },
    async cancelarPedidoInventario(pedidoId) {
      const { data, error } = await db.rpc("cancelar_pedido_inventario", { p_pedido_id: String(pedidoId) });
      if (error) throw new Error("No se pudo cancelar el pedido: " + error.message);
      return data;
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
    },
    async actualizarTasaUsdt(valor) {
      const tasa = Number(valor);
      if (!Number.isFinite(tasa) || tasa <= 0) throw new Error("La tasa USDT/VES debe ser mayor que cero.");
      const actualizadoAt = new Date().toISOString();
      const { data, error } = await db
        .from("configuracion")
        .update({
          valor: String(tasa),
          actualizado_at: actualizadoAt
        })
        .eq("clave", "tasa_usdt")
        .select("valor, actualizado_at")
        .single();
      if (error) throw new Error("No se pudo actualizar la tasa USDT/VES en Supabase: " + error.message);
      const tasaGuardada = Number(String(data.valor).replace(",", "."));
      if (!Number.isFinite(tasaGuardada) || tasaGuardada <= 0) {
        throw new Error("Supabase devolvió una tasa USDT/VES inválida.");
      }
      return { tasa: tasaGuardada, actualizadoAt: data.actualizado_at };
    },
    async obtenerHistorialTasaUsdt(limite = 25) {
      const cantidad = Math.max(1, Math.min(100, Math.floor(Number(limite) || 25)));
      const { data, error } = await db
        .from("historial_tasa_usdt")
        .select("id, cambiado_at, valor_anterior, valor_nuevo, cambiado_por_email")
        .order("cambiado_at", { ascending: false })
        .limit(cantidad);
      if (error) throw new Error("No se pudo leer el historial de la tasa: " + error.message);
      return data || [];
    }
  };
})();
