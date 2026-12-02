(() => {
  const menu = document.getElementById("btnAbrirMenu");
  const contenedor = menu && menu.parentElement;
  if (!contenedor || !window.LimzaDB) return;

  const estilos = document.createElement("style");
  estilos.textContent = `
    .usdt-rate {
      min-width: 106px;
      min-height: 40px;
      padding: 5px 14px;
      border: 1px solid #2e3033;
      border-radius: 999px;
      background: #1e1f20;
      color: #e3e3e3;
      font-size: 0.74rem;
      font-weight: 600;
      line-height: 1.15;
      text-align: center;
      white-space: nowrap;
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
      box-sizing: border-box;
    }
    .usdt-rate > span:first-child {
      color: #f97316;
      font-size: 0.58rem;
      font-weight: 700;
      letter-spacing: 0.1em;
    }
    .usdt-rate > span:last-child {
      font-size: 0.76rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }
    .navbar .navbar-actions {
      gap: 8px;
    }
    body.light-mode .usdt-rate {
      border-color: rgba(255, 255, 255, 0.16);
      background: #1e1f20;
      color: #e3e3e3;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
    }
    body.light-mode .usdt-rate > span:first-child {
      color: #fb923c;
    }
    @media (max-width: 375px) {
      .usdt-rate {
        min-width: 82px;
        min-height: 36px;
        padding: 4px 10px;
      }
      .usdt-rate > span:first-child {
        font-size: 0.52rem;
      }
      .usdt-rate > span:last-child {
        font-size: 0.68rem;
      }
    }
  `;
  document.head.appendChild(estilos);

  const elemento = document.createElement("span");
  elemento.id = "tasaUsdt";
  elemento.className = "usdt-rate";
  elemento.setAttribute("role", "status");
  elemento.setAttribute("aria-live", "polite");
  elemento.setAttribute("aria-label", "Tasa manual de USDT/VES");
  const etiqueta = document.createElement("span");
  etiqueta.textContent = "USDT / VES";
  const valor = document.createElement("span");
  valor.textContent = "Bs. buscando...";
  elemento.append(etiqueta, valor);
  contenedor.insertBefore(elemento, menu);

  async function consultarTasa() {
    try {
      const { tasa, actualizadoAt } = await window.LimzaDB.obtenerTasaUsdt();
      const fmt = new Intl.NumberFormat("es-VE", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(tasa);
      valor.textContent = `Bs. ${fmt}`;
      const fechaFmt = new Intl.DateTimeFormat("es-VE", {
        dateStyle: "short",
        timeStyle: "short"
      }).format(new Date(actualizadoAt || Date.now()));
      elemento.title = `Tasa manual USDT/VES (actualizada ${fechaFmt}).`;
    } catch (err) {
      console.error("Error leyendo tasa USDT:", err);
      valor.textContent = "Bs. --";
    }
  }

  consultarTasa();
})();
