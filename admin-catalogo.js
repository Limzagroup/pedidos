(() => {
  const TABLE = 'catalogo';
  const STORAGE_BUCKET = 'catalogo-productos';
  const MAX_IMAGE_SIZE = 500 * 1024;
  const MAX_SOURCE_IMAGE_SIZE = 25 * 1024 * 1024;
  const MAX_IMAGE_DIMENSION = 1920;
  const MIN_IMAGE_DIMENSION = 320;
  const WEBP_QUALITY = 0.9;
  const ORDER_NOTIFICATION_POLL_INTERVAL = 30000;
  const MAX_TRACKED_ORDER_IDS = 1000;
  const LOW_STOCK_ALERT_DISMISSED_STORAGE_PREFIX = 'limza_inventory_alert_dismissed_v1:';
  const db = window.LimzaDB && window.LimzaDB.client;
  const byId = id => document.getElementById(id);
  byId('toggleLoginPassword').addEventListener('click', event => {
    const button = event.currentTarget;
    const password = byId('loginPassword');
    const mostrar = password.type === 'password';
    password.type = mostrar ? 'text' : 'password';
    button.setAttribute('aria-label', `${mostrar ? 'Ocultar' : 'Mostrar'} contraseña`);
    button.setAttribute('aria-pressed', String(mostrar));
    button.querySelector('i').className = `bi ${mostrar ? 'bi-eye-slash' : 'bi-eye'}`;
  });
  const state = {
    products: [],
    selected: null,
    pendingImage: null,
    removeImage: false,
    previewUrl: '',
    busy: false,
    imageProcessing: false,
    rateBusy: false,
    inventoryBusy: false,
    ordersBusy: false,
    backordersBusy: false,
    movementProductCode: '',
    rateLoadVersion: 0,
    historyLoadVersion: 0,
    mode: 'add',
    orders: [],
    orderNotificationInterval: null,
    orderNotificationBusy: false,
    orderNotificationVersion: 0,
    orderNotificationReadVersion: 0,
    orderNotificationErrorMessage: '',
    orderNotificationKnownIds: null,
    orderNotificationFocusHandler: null,
    orderNotificationVisibilityHandler: null,
    backorders: [],
    backordersLoaded: false,
    backordersVersion: 0,
    lowStockOnly: false,
    lowStockAlertDismissed: false,
    lowStockAlertDismissalKey: ''
  };

  if (!db) {
    setLoginStatus('No se pudo inicializar Supabase. Revisa la configuración del proyecto.', true);
    return;
  }

  byId('loginForm').addEventListener('submit', signIn);
  byId('logoutButton').addEventListener('click', signOut);
  byId('addProductsButton').addEventListener('click', () => switchMode('add'));
  byId('editProductsButton').addEventListener('click', () => switchMode('edit'));
  byId('inventoryManagementButton').addEventListener('click', () => switchMode('inventory'));
  byId('ordersManagementButton').addEventListener('click', () => switchMode('orders'));
  byId('backordersManagementButton').addEventListener('click', () => switchMode('backorders'));
  byId('guidesManagementButton').addEventListener('click', () => switchMode('guides'));
  byId('rateSettingsButton').addEventListener('click', () => switchMode('rate'));
  byId('newProductButton').addEventListener('click', () => switchMode('add'));
  byId('cancelEditButton').addEventListener('click', resetEditor);
  byId('deleteProductButton').addEventListener('click', deleteProduct);
  byId('productForm').addEventListener('submit', saveProduct);
  byId('rateForm').addEventListener('submit', saveRate);
  byId('refreshRateHistoryButton').addEventListener('click', loadRateHistory);
  byId('productSearch').addEventListener('input', renderProducts);
  byId('productImage').addEventListener('change', selectImage);
  byId('removeImageButton').addEventListener('click', removeSelectedImage);
  byId('movementProductCode').addEventListener('input', updateMovementProductSelection);
  byId('inventoryMovementForm').addEventListener('submit', saveInventoryMovement);
  byId('inventorySearch').addEventListener('input', renderInventoryProducts);
  byId('lowStockFilterButton').addEventListener('click', toggleLowStockFilter);
  byId('lowStockAlertButton').addEventListener('click', showLowStockInventory);
  byId('lowStockAlertDismissButton').addEventListener('click', dismissLowStockAlert);
  byId('refreshOrdersButton').addEventListener('click', loadOrders);
  byId('refreshBackordersButton').addEventListener('click', loadBackorders);

  db.auth.getSession().then(({ data, error }) => {
    if (error) throw error;
    if (data.session) return authorize(data.session.user);
  }).catch(error => setLoginStatus(error.message, true));

  db.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT') showLogin();
  });

  async function signIn(event) {
    event.preventDefault();
    const button = byId('loginButton');
    button.disabled = true;
    setLoginStatus('Verificando acceso…', false);
    try {
      const { data, error } = await db.auth.signInWithPassword({
        email: byId('loginEmail').value.trim(),
        password: byId('loginPassword').value
      });
      if (error) throw error;
      await authorize(data.user);
    } catch (error) {
      setLoginStatus(error.message || 'No se pudo iniciar sesión.', true);
    } finally {
      button.disabled = false;
    }
  }

  async function authorize(user) {
    if (!user || !user.id) {
      showLogin();
      return;
    }
    state.lowStockAlertDismissalKey = `${LOW_STOCK_ALERT_DISMISSED_STORAGE_PREFIX}${user.id}`;
    state.lowStockAlertDismissed = window.sessionStorage.getItem(state.lowStockAlertDismissalKey) === '1';
    setLoginStatus('Comprobando permisos…', false);
    const { data, error } = await db
      .from('catalogo_admins')
      .select('user_id')
      .eq('user_id', user.id)
      .eq('activo', true)
      .maybeSingle();
    if (error) {
      showLogin();
      setLoginStatus('No se pudieron verificar los permisos. Aplica la configuración SQL de administración y vuelve a intentar.', true);
      return;
    }
    if (!data) {
      const { error: signOutError } = await db.auth.signOut();
      showLogin();
      setLoginStatus(
        signOutError
          ? 'Esta cuenta no está autorizada y no se pudo cerrar su sesión: ' + signOutError.message
          : 'Esta cuenta no está autorizada para administrar el catálogo.',
        true
      );
      return;
    }
    byId('loginPanel').hidden = true;
    byId('adminPanel').hidden = false;
    setLoginStatus('', false);
    await loadProducts();
    await startOrderNotifications();
    try {
      await refreshBackordersData();
    } catch (error) {
      showAdminStatus('No se pudo actualizar el contador de backorders: ' + error.message, true);
    }
    if (new URLSearchParams(window.location.search).get('section') === 'guides') {
      switchMode('guides');
      window.history.replaceState(null, '', window.location.pathname);
    }
  }

  async function signOut() {
    const { error } = await db.auth.signOut();
    if (error) showAdminStatus('No se pudo cerrar sesión: ' + error.message, true);
  }

  function showLogin() {
    stopOrderNotifications();
    if (state.lowStockAlertDismissalKey) {
      window.sessionStorage.removeItem(state.lowStockAlertDismissalKey);
    }
    state.lowStockAlertDismissalKey = '';
    state.lowStockAlertDismissed = false;
    state.backordersVersion += 1;
    setBackordersBusy(false);
    state.backorders = [];
    state.backordersLoaded = false;
    updateBackorderBadge(0);
    renderBackorders();
    updateLowStockAlert();
    setBackordersStatus('', false);
    byId('adminPanel').hidden = true;
    byId('loginPanel').hidden = false;
  }

  async function loadProducts() {
    showAdminStatus('', false);
    const { data, error } = await db
      .from(TABLE)
      .select('*')
      .order('orden', { ascending: true, nullsFirst: false });
    if (error) {
      showAdminStatus('No se pudo cargar el catálogo: ' + error.message, true);
      return false;
    }
    state.products = data || [];
    byId('productCount').textContent = String(state.products.length);
    updateLowStockAlert();
    renderProducts();
    return true;
  }

  function getInventoryLevel(product) {
    if (product.stock_actual == null || product.stock_actual === '') return null;
    const stock = Number(product.stock_actual);
    const minimumValue = product.stock_minimo == null || product.stock_minimo === ''
      ? 0
      : Number(product.stock_minimo);
    const minimum = Number.isSafeInteger(minimumValue) && minimumValue >= 0 ? minimumValue : 0;
    return Number.isSafeInteger(stock) && stock >= 0 ? { stock, minimum } : null;
  }

  function isLowStock(product) {
    const level = getInventoryLevel(product);
    return Boolean(level && level.stock <= level.minimum);
  }

  function updateLowStockAlert() {
    const lowStockProducts = state.products.filter(isLowStock);
    const exhaustedCount = lowStockProducts.filter(product => getInventoryLevel(product).stock === 0).length;
    const count = lowStockProducts.length;
    const badge = byId('lowStockCount');
    badge.textContent = String(count);
    badge.hidden = count === 0;
    badge.setAttribute('aria-label', `${count} artículos bajo el mínimo`);

    const filterCount = byId('lowStockFilterCount');
    filterCount.textContent = String(count);
    filterCount.hidden = count === 0;
    const filterButton = byId('lowStockFilterButton');
    filterButton.setAttribute('aria-pressed', String(state.lowStockOnly));
    filterButton.classList.toggle('btn-warning', state.lowStockOnly);
    filterButton.classList.toggle('btn-outline-warning', !state.lowStockOnly);
    filterButton.classList.toggle('text-dark', state.lowStockOnly);

    const alert = byId('lowStockAlert');
    alert.hidden = count === 0 || state.lowStockAlertDismissed;
    alert.className = `low-stock-alert-card mb-3 ${exhaustedCount ? 'is-critical' : 'is-warning'}`;
    byId('lowStockAlertTitle').textContent = 'Inventario bajo';
    byId('lowStockAlertCount').textContent = `${count} ${count === 1 ? 'artículo' : 'artículos'}`;
    byId('lowStockAlertIcon').className = `bi ${exhaustedCount ? 'bi-exclamation-triangle-fill' : 'bi-exclamation-circle-fill'}`;
    const lowButAvailableCount = count - exhaustedCount;
    const summary = [];
    if (exhaustedCount) summary.push(`${exhaustedCount} agotado${exhaustedCount === 1 ? '' : 's'}`);
    if (lowButAvailableCount) summary.push(`${lowButAvailableCount} con stock bajo`);
    byId('lowStockAlertMessage').textContent = summary.join(' · ');
    renderLowStockBackorderRecords();
  }

  function dismissLowStockAlert() {
    if (!state.lowStockAlertDismissalKey) return;
    state.lowStockAlertDismissed = true;
    window.sessionStorage.setItem(state.lowStockAlertDismissalKey, '1');
    byId('lowStockAlert').hidden = true;
  }

  function renderLowStockBackorderRecords() {
    const section = byId('lowStockBackorderRecords');
    const list = byId('lowStockBackorderList');
    list.replaceChildren();
    section.hidden = !state.backordersLoaded;
    if (!state.backordersLoaded) return;

    const groupsByCode = new Map();
    state.backorders
      .forEach(line => {
        const code = String(line.codigo || '');
        if (!groupsByCode.has(code)) {
          groupsByCode.set(code, {
            codigo: code,
            nombre: String(line.nombre || 'Sin descripción'),
            empaque: String(line.empaque || ''),
            items: []
          });
        }
        groupsByCode.get(code).items.push(line);
      });

    const groups = [...groupsByCode.values()].sort((a, b) => a.codigo.localeCompare(b.codigo, 'es'));
    if (!groups.length) {
      const empty = document.createElement('li');
      empty.className = 'low-stock-backorder-empty';
      empty.textContent = 'Sin pendientes aprobados.';
      list.appendChild(empty);
      return;
    }

    groups.forEach(group => {
      const item = document.createElement('li');
      item.className = 'low-stock-backorder-item';
      const heading = document.createElement('div');
      heading.className = 'd-flex justify-content-between align-items-start gap-2';
      const productName = document.createElement('strong');
      productName.className = 'small';
      productName.textContent = `${group.nombre}${group.empaque ? ` · ${group.empaque}` : ''} · COD ${group.codigo}`;
      const total = group.items.reduce((sum, line) => sum + Math.max(0, Number(line.cantidad_backorder) || 0), 0);
      const quantity = document.createElement('span');
      quantity.className = 'badge bg-dark flex-shrink-0';
      quantity.textContent = `${total} ${total === 1 ? 'pendiente' : 'pendientes'}`;
      heading.append(productName, quantity);
      item.appendChild(heading);

      group.items.forEach((line, index) => {
        const record = document.createElement('span');
        record.className = 'd-block small';
        const pending = Math.max(0, Number(line.cantidad_backorder) || 0);
        record.textContent = `FIFO ${index + 1} · ${String(line.cliente || 'Cliente sin nombre')} · Pedido ${formatOrderNumber(line.pedido_id)} · ${pending} ${pending === 1 ? 'unidad' : 'unidades'}`;
        item.appendChild(record);
      });
      list.appendChild(item);
    });
  }

  function toggleLowStockFilter() {
    state.lowStockOnly = !state.lowStockOnly;
    updateLowStockAlert();
    renderInventoryProducts();
  }

  function showLowStockInventory() {
    state.lowStockOnly = true;
    updateLowStockAlert();
    if (state.mode === 'inventory') {
      loadInventory();
    } else {
      switchMode('inventory');
    }
  }

  function renderProducts() {
    const list = byId('productList');
    const query = byId('productSearch').value.trim().toLocaleLowerCase();
    const results = state.products.filter(product =>
      [product.codigo, product.producto, product.marca, product.subcategoria]
        .some(value => String(value || '').toLocaleLowerCase().includes(query))
    );
    list.replaceChildren();
    byId('emptyList').hidden = results.length > 0;
    results.forEach(product => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'product-row';
      button.setAttribute('aria-current', String(Boolean(state.selected && state.selected.codigo === product.codigo)));
      button.addEventListener('click', () => editProduct(product));

      if (product.imagen) {
        const image = document.createElement('img');
        image.src = product.imagen;
        image.alt = '';
        image.loading = 'lazy';
        image.addEventListener('error', () => image.replaceWith(makePlaceholder()), { once: true });
        button.appendChild(image);
      } else {
        button.appendChild(makePlaceholder());
      }

      const details = document.createElement('span');
      details.className = 'min-w-0';
      const name = document.createElement('span');
      name.className = 'd-block fw-semibold text-truncate';
      name.textContent = String(product.producto || 'Sin descripción');
      const code = document.createElement('span');
      code.className = 'product-description d-block';
      code.textContent = `${String(product.codigo || '')} · $${Number(product.precio_venta || 0).toFixed(2)}${String(product.publicacion || '').toUpperCase() === 'SI' ? '' : ' · Oculto'}`;
      details.append(name, code);
      button.appendChild(details);
      list.appendChild(button);
    });
  }

  async function loadInventory() {
    setInventoryBusy(true);
    setInventoryStatus('Cargando inventario…', false);
    try {
      const { error: schemaError } = await db.from(TABLE).select('codigo, stock_actual, stock_minimo').limit(1);
      if (schemaError) throw new Error('Aplica supabase-inventario.sql en Supabase antes de usar el inventario.');
      if (!await loadProducts()) throw new Error('No se pudo actualizar la lista de artículos.');
      await refreshInventoryData();
      setInventoryStatus('', false);
    } catch (error) {
      setInventoryStatus(error.message || 'No se pudo cargar el inventario.', true);
    } finally {
      setInventoryBusy(false);
    }
  }

  async function refreshInventoryData() {
    populateInventoryProductOptions();
    renderInventoryProducts();
    const movements = await window.LimzaDB.obtenerMovimientosInventario(25);
    renderInventoryHistory(movements);
  }

  function populateInventoryProductOptions() {
    const suggestions = byId('movementProductOptions');
    const selectedCode = state.movementProductCode;
    suggestions.replaceChildren();
    state.products.forEach(product => {
      const option = document.createElement('option');
      option.value = movementProductLabel(product);
      suggestions.appendChild(option);
    });
    if (selectedCode) {
      const selectedProduct = state.products.find(product => String(product.codigo) === selectedCode);
      byId('movementProductCode').value = selectedProduct ? movementProductLabel(selectedProduct) : '';
      if (!selectedProduct) state.movementProductCode = '';
    }
  }

  function movementProductLabel(product) {
    return `${String(product.codigo)} · ${String(product.producto || 'Sin descripción')}`;
  }

  function updateMovementProductSelection() {
    const selectedLabel = byId('movementProductCode').value.trim();
    const selectedProduct = state.products.find(product => movementProductLabel(product) === selectedLabel);
    state.movementProductCode = selectedProduct ? String(selectedProduct.codigo) : '';
  }

  function renderInventoryProducts() {
    const rows = byId('inventoryRows');
    const query = byId('inventorySearch').value.trim().toLocaleLowerCase();
    rows.replaceChildren();
    const products = state.products.filter(product =>
      (!state.lowStockOnly || isLowStock(product)) &&
      [product.codigo, product.producto, product.marca]
        .some(value => String(value || '').toLocaleLowerCase().includes(query))
    );
    if (!products.length) {
      const row = document.createElement('tr');
      const empty = document.createElement('td');
      empty.colSpan = 4;
      empty.className = 'text-muted text-center py-4';
      empty.textContent = state.lowStockOnly && !state.products.some(isLowStock)
        ? 'No hay artículos en su mínimo o por debajo.'
        : 'No hay artículos que coincidan.';
      row.appendChild(empty);
      rows.appendChild(row);
      return;
    }

    products.forEach(product => {
      const row = document.createElement('tr');
      const productCell = document.createElement('td');
      productCell.className = 'inventory-product-cell';
      const name = document.createElement('span');
      name.className = 'd-block fw-semibold';
      name.textContent = String(product.producto || 'Sin descripción');
      const code = document.createElement('small');
      code.className = 'text-muted';
      code.textContent = String(product.codigo || '');
      productCell.append(name, code);

      const stockCell = document.createElement('td');
      stockCell.className = 'inventory-stock-cell';
      const stockValue = document.createElement('span');
      stockValue.className = 'inventory-stock-value';
      const inventoryLevel = getInventoryLevel(product);
      stockValue.textContent = inventoryLevel
        ? `${inventoryLevel.stock} ${inventoryLevel.stock === 1 ? 'unidad' : 'unidades'}`
        : 'Sin dato';
      stockCell.appendChild(stockValue);
      if (inventoryLevel && inventoryLevel.stock <= inventoryLevel.minimum) {
        const warning = document.createElement('span');
        warning.className = 'badge text-bg-warning ms-2';
        warning.textContent = inventoryLevel.stock === 0 ? 'Agotado' : 'Bajo mínimo';
        stockCell.appendChild(warning);
      }

      const minimumCell = document.createElement('td');
      minimumCell.className = 'inventory-minimum-cell';
      const minimumInput = document.createElement('input');
      minimumInput.className = 'form-control form-control-sm inventory-minimum-input';
      minimumInput.type = 'number';
      minimumInput.min = '0';
      minimumInput.step = '1';
      minimumInput.value = String(Number(product.stock_minimo) || 0);
      minimumInput.setAttribute('aria-label', `Stock mínimo de ${String(product.producto || product.codigo)}`);
      minimumCell.appendChild(minimumInput);

      const actionCell = document.createElement('td');
      actionCell.className = 'inventory-action-cell';
      const saveButton = document.createElement('button');
      saveButton.className = 'btn btn-outline-primary btn-sm inventory-save-button';
      saveButton.type = 'button';
      saveButton.textContent = 'Guardar mínimo';
      saveButton.addEventListener('click', () => saveStockMinimum(product, minimumInput, saveButton));
      actionCell.appendChild(saveButton);
      row.append(productCell, stockCell, minimumCell, actionCell);
      rows.appendChild(row);
    });
  }

  async function saveInventoryMovement(event) {
    event.preventDefault();
    if (state.inventoryBusy) return;
    updateMovementProductSelection();
    const code = state.movementProductCode;
    const delta = Number(byId('movementDelta').value);
    const note = byId('movementNote').value.trim();
    if (!code || !Number.isSafeInteger(delta) || delta === 0 || !note) {
      setInventoryStatus('Elige un artículo de las sugerencias, indica una cantidad entera distinta de cero y escribe el motivo.', true);
      return;
    }

    setInventoryBusy(true);
    setInventoryStatus('Registrando movimiento…', false);
    try {
      const result = await window.LimzaDB.registrarMovimientoInventario(code, delta, note);
      const allocated = Number(result.backorders_asignados) || 0;
      const action = delta > 0 ? `Se añadieron ${delta} unidades.` : `Se ajustó el stock en ${delta} unidades.`;
      setInventoryStatus(
        `${action} Disponibles: ${result.stock_actual}.${allocated ? ` ${allocated} unidades se asignaron a backorders FIFO.` : ''}`,
        false
      );
      byId('inventoryMovementForm').reset();
      state.movementProductCode = '';
      const productLoaded = await loadProducts();
      if (!productLoaded) throw new Error('El movimiento se guardó, pero no se pudo recargar la lista de artículos.');
      await refreshInventoryData();
      if (state.backordersLoaded) {
        try {
          await refreshBackordersData();
        } catch (error) {
          showAdminStatus('El movimiento se guardó, pero no se pudo actualizar el contador de backorders: ' + error.message, true);
        }
      }
    } catch (error) {
      setInventoryStatus(error.message || 'No se pudo registrar el movimiento.', true);
    } finally {
      setInventoryBusy(false);
    }
  }

  async function saveStockMinimum(product, input, button) {
    if (state.inventoryBusy) return;
    const minimum = Number(input.value);
    if (!Number.isSafeInteger(minimum) || minimum < 0) {
      setInventoryStatus('El stock mínimo debe ser un número entero igual o mayor que cero.', true);
      input.focus();
      return;
    }
    setInventoryBusy(true);
    setInventoryStatus('Guardando stock mínimo…', false);
    try {
      const saved = await window.LimzaDB.actualizarStockMinimo(String(product.codigo), minimum);
      product.stock_minimo = saved;
      updateLowStockAlert();
      renderInventoryProducts();
      setInventoryStatus(`Stock mínimo de ${String(product.codigo)} actualizado a ${saved} unidades.`, false);
    } catch (error) {
      setInventoryStatus(error.message || 'No se pudo guardar el stock mínimo.', true);
      button.focus();
    } finally {
      setInventoryBusy(false);
    }
  }

  function renderInventoryHistory(movements) {
    const list = byId('inventoryHistoryList');
    list.replaceChildren();
    if (!movements.length) {
      const empty = document.createElement('p');
      empty.className = 'text-muted small mb-0';
      empty.textContent = 'Sin movimientos por ahora.';
      list.appendChild(empty);
      return;
    }
    movements.forEach(movement => {
      const item = document.createElement('article');
      item.className = 'rate-history-item';
      const amount = document.createElement('span');
      amount.className = 'rate-history-values';
      const delta = Number(movement.cantidad_delta);
      amount.textContent = `${String(movement.codigo)} · ${delta > 0 ? '+' : ''}${delta} → ${Number(movement.stock_resultante)} disponibles`;
      const meta = document.createElement('span');
      meta.className = 'rate-history-meta';
      const date = new Date(movement.creado_at);
      const dateText = Number.isNaN(date.getTime())
        ? 'Fecha no disponible'
        : new Intl.DateTimeFormat('es-VE', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
      const type = String(movement.tipo || '').replace(/_/g, ' ');
      meta.textContent = `${dateText} · ${type} · ${String(movement.nota || '')}`;
      item.append(amount, meta);
      list.appendChild(item);
    });
  }

  async function loadOrders() {
    if (state.ordersBusy) return;
    setOrdersBusy(true);
    setOrdersStatus('Cargando pedidos…', false);
    try {
      const { error: schemaError } = await db.from('pedidos').select('estado_inventario').limit(1);
      if (schemaError) throw new Error('Aplica supabase-inventario.sql en Supabase antes de usar los pedidos.');
      await refreshOrdersData();
      try {
        await markOrdersSeen(
          state.orders
            .filter(order => String(order.estado_inventario || '').toLowerCase() === 'pendiente')
            .map(order => order.id)
        );
        setOrdersStatus('', false);
      } catch (error) {
        setOrdersStatus(`Los pedidos cargaron, pero no se pudieron marcar como leídos: ${error.message}`, true);
      }
    } catch (error) {
      state.orders = [];
      renderOrders();
      setOrdersStatus(error.message || 'No se pudieron cargar los pedidos.', true);
    } finally {
      setOrdersBusy(false);
    }
  }

  async function refreshOrdersData() {
    state.orders = await window.LimzaDB.obtenerPedidosInventario(50);
    renderOrders();
  }

  async function loadBackorders() {
    if (state.backordersBusy) return;
    const version = state.backordersVersion;
    setBackordersBusy(true);
    setBackordersStatus('Cargando backorders…', false);
    try {
      await refreshBackordersData();
      if (version !== state.backordersVersion) return;
      setBackordersStatus('', false);
    } catch (error) {
      if (version !== state.backordersVersion) return;
      state.backorders = [];
      state.backordersLoaded = false;
      updateBackorderBadge(0);
      renderBackorders();
      updateLowStockAlert();
      setBackordersStatus(
        `No se pudieron cargar los backorders: ${error.message} Si la función no existe, actualiza supabase-inventario-backorder-approval.sql en Supabase.`,
        true
      );
    } finally {
      if (version === state.backordersVersion) setBackordersBusy(false);
    }
  }

  async function refreshBackordersData() {
    const version = state.backordersVersion;
    const backorders = await window.LimzaDB.obtenerBackorders();
    if (version !== state.backordersVersion) return;
    state.backorders = backorders;
    state.backordersLoaded = true;
    updateBackorderBadge(state.backorders.length);
    renderBackorders();
    updateLowStockAlert();
  }

  function updateBackorderBadge(count) {
    const lineCount = Math.max(0, Number(count) || 0);
    const badge = byId('backorderCount');
    badge.textContent = String(lineCount);
    badge.hidden = lineCount === 0;
    badge.setAttribute('aria-label', `${lineCount} líneas pendientes de backorder`);
  }

  function renderBackorders() {
    const list = byId('backordersList');
    list.replaceChildren();
    const groupsByCode = new Map();
    state.backorders.forEach(line => {
      const code = String(line.codigo || '');
      if (!groupsByCode.has(code)) {
        groupsByCode.set(code, {
          codigo: code,
          nombre: String(line.nombre || 'Sin descripción'),
          empaque: String(line.empaque || ''),
          items: []
        });
      }
      groupsByCode.get(code).items.push(line);
    });
    const groups = [...groupsByCode.values()].sort((a, b) => a.codigo.localeCompare(b.codigo, 'es'));
    const totalUnits = state.backorders.reduce((sum, line) => sum + Math.max(0, Number(line.cantidad_backorder) || 0), 0);
    byId('backorderProductCount').textContent = String(groups.length);
    byId('backorderUnitCount').textContent = String(totalUnits);

    if (!groups.length) {
      const empty = document.createElement('p');
      empty.className = 'text-muted text-center py-4 mb-0';
      empty.textContent = 'No hay backorders aprobados pendientes de inventario.';
      list.appendChild(empty);
      return;
    }

    groups.forEach(group => {
      const card = document.createElement('article');
      card.className = 'backorder-product-card';
      const header = document.createElement('div');
      header.className = 'd-flex justify-content-between align-items-start gap-2 mb-2';
      const details = document.createElement('div');
      const title = document.createElement('h3');
      title.className = 'h6 fw-bold mb-1';
      title.textContent = group.empaque ? `${group.nombre} · ${group.empaque}` : group.nombre;
      const code = document.createElement('span');
      code.className = 'small text-muted';
      code.textContent = `COD ${group.codigo}`;
      details.append(title, code);
      const pendingUnits = group.items.reduce((sum, line) => sum + Math.max(0, Number(line.cantidad_backorder) || 0), 0);
      const total = document.createElement('span');
      total.className = 'badge text-bg-warning flex-shrink-0';
      total.textContent = `${pendingUnits} ${pendingUnits === 1 ? 'unidad' : 'unidades'}`;
      header.append(details, total);
      card.appendChild(header);

      group.items.forEach((line, index) => {
        const row = document.createElement('div');
        row.className = 'backorder-queue-line';
        const orderDetails = document.createElement('div');
        const order = document.createElement('strong');
        order.className = 'd-block small';
        order.textContent = `Pedido ${formatOrderNumber(line.pedido_id)} · ${String(line.cliente || 'Cliente sin nombre')}`;
        const seller = document.createElement('span');
        seller.className = 'small text-muted d-block';
        seller.textContent = `Vendedor: ${String(line.vendedor || 'N/D')}`;
        const quantities = document.createElement('span');
        quantities.className = 'small text-muted d-block';
        quantities.textContent = `Solicitadas ${Number(line.cantidad_pedida) || 0} · Confirmadas ${Number(line.cantidad_confirmada) || 0}`;
        orderDetails.append(order, seller, quantities);
        const queueInfo = document.createElement('div');
        queueInfo.className = 'd-flex align-items-center gap-2';
        const position = document.createElement('span');
        position.className = 'badge text-bg-secondary';
        position.textContent = `FIFO ${index + 1}`;
        const quantity = document.createElement('span');
        quantity.className = 'small fw-semibold text-nowrap';
        const pending = Math.max(0, Number(line.cantidad_backorder) || 0);
        quantity.textContent = `${pending} pendiente${pending === 1 ? '' : 's'}`;
        queueInfo.append(position, quantity);
        row.append(orderDetails, queueInfo);
        card.appendChild(row);
      });
      list.appendChild(card);
    });
  }

  async function startOrderNotifications() {
    stopOrderNotifications();
    const version = state.orderNotificationVersion;
    try {
      const { error } = await db.from('pedidos_notificaciones_leidas').select('pedido_id').limit(1);
      if (error) throw new Error('Aplica supabase-pedidos-notificaciones.sql en Supabase para sincronizar las notificaciones.');
      await checkForNewOrders(version);
      if (version !== state.orderNotificationVersion) return;
      state.orderNotificationInterval = window.setInterval(() => {
        checkForNewOrders(version).catch(reportOrderNotificationError);
      }, ORDER_NOTIFICATION_POLL_INTERVAL);
      state.orderNotificationFocusHandler = () => {
        checkForNewOrders(version).catch(reportOrderNotificationError);
      };
      state.orderNotificationVisibilityHandler = () => {
        if (!document.hidden) checkForNewOrders(version).catch(reportOrderNotificationError);
      };
      window.addEventListener('focus', state.orderNotificationFocusHandler);
      document.addEventListener('visibilitychange', state.orderNotificationVisibilityHandler);
    } catch (error) {
      if (version === state.orderNotificationVersion) reportOrderNotificationError(error);
    }
  }

  async function checkForNewOrders(version) {
    if (state.orderNotificationBusy || version !== state.orderNotificationVersion) return;
    state.orderNotificationBusy = true;
    const readVersion = state.orderNotificationReadVersion;
    try {
      const currentIds = await window.LimzaDB.obtenerIdsPedidosInventario(500);
      if (version !== state.orderNotificationVersion) return;
      const readIds = await window.LimzaDB.obtenerIdsPedidosLeidos(currentIds);
      if (version !== state.orderNotificationVersion) return;
      if (readVersion !== state.orderNotificationReadVersion) return;
      const readSet = new Set(readIds);
      const unreadIds = currentIds.filter(id => !readSet.has(id));
      const previouslyKnownIds = state.orderNotificationKnownIds;
      const knownSet = new Set(previouslyKnownIds || []);
      const newIds = previouslyKnownIds
        ? currentIds.filter(id => !knownSet.has(id))
        : [];
      state.orderNotificationKnownIds = [...new Set([...(previouslyKnownIds || []), ...currentIds])]
        .slice(0, MAX_TRACKED_ORDER_IDS);
      updateNewOrdersBadge(unreadIds.length);
      clearOrderNotificationError();

      if (newIds.length && state.mode === 'orders' && !state.ordersBusy) {
        await loadOrders();
      }
    } finally {
      if (version === state.orderNotificationVersion) state.orderNotificationBusy = false;
    }
  }

  async function markOrdersSeen(orderIds) {
    const version = state.orderNotificationVersion;
    await window.LimzaDB.marcarPedidosLeidos(orderIds);
    if (version !== state.orderNotificationVersion) return;
    const readVersion = ++state.orderNotificationReadVersion;
    const currentIds = await window.LimzaDB.obtenerIdsPedidosInventario(500);
    const readIds = await window.LimzaDB.obtenerIdsPedidosLeidos(currentIds);
    if (version !== state.orderNotificationVersion || readVersion !== state.orderNotificationReadVersion) return;
    const readSet = new Set(readIds);
    updateNewOrdersBadge(currentIds.filter(id => !readSet.has(id)).length);
  }

  function updateNewOrdersBadge(count) {
    const badge = byId('newOrdersCount');
    const unreadCount = Math.max(0, Number(count) || 0);
    badge.textContent = String(unreadCount);
    badge.hidden = unreadCount === 0;
    badge.setAttribute('aria-label', `${unreadCount} pedidos nuevos sin ver`);
  }

  function reportOrderNotificationError(error) {
    const detail = error && error.message ? error.message : 'Error desconocido.';
    state.orderNotificationErrorMessage = `No se pudo actualizar el contador de pedidos: ${detail}`;
    console.error(state.orderNotificationErrorMessage);
    showAdminStatus(state.orderNotificationErrorMessage, true);
  }

  function clearOrderNotificationError() {
    if (!state.orderNotificationErrorMessage) return;
    if (byId('adminStatus').textContent === state.orderNotificationErrorMessage) {
      showAdminStatus('', false);
    }
    state.orderNotificationErrorMessage = '';
  }

  function stopOrderNotifications() {
    state.orderNotificationVersion += 1;
    if (state.orderNotificationInterval !== null) {
      window.clearInterval(state.orderNotificationInterval);
    }
    state.orderNotificationInterval = null;
    if (state.orderNotificationFocusHandler) {
      window.removeEventListener('focus', state.orderNotificationFocusHandler);
    }
    if (state.orderNotificationVisibilityHandler) {
      document.removeEventListener('visibilitychange', state.orderNotificationVisibilityHandler);
    }
    state.orderNotificationFocusHandler = null;
    state.orderNotificationVisibilityHandler = null;
    state.orderNotificationBusy = false;
    state.orderNotificationKnownIds = null;
    state.orderNotificationErrorMessage = '';
    updateNewOrdersBadge(0);
  }

  function renderOrders() {
    const list = byId('ordersList');
    const currencyFormatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD'
    });
    const createMetaItem = (labelText, valueText, className = '') => {
      const item = document.createElement('div');
      item.className = `order-admin-meta-item ${className}`.trim();
      const label = document.createElement('span');
      label.className = 'order-admin-meta-label';
      label.textContent = labelText;
      const value = document.createElement('strong');
      value.className = 'order-admin-meta-value';
      value.textContent = valueText;
      item.append(label, value);
      return item;
    };
    list.replaceChildren();
    if (!state.orders.length) {
      const empty = document.createElement('p');
      empty.className = 'text-muted text-center py-4 mb-0';
      empty.textContent = 'No hay pedidos recientes.';
      list.appendChild(empty);
      return;
    }

    state.orders.forEach(order => {
      const card = document.createElement('article');
      card.className = 'order-admin-card';
      const header = document.createElement('div');
      header.className = 'order-admin-header';
      const title = document.createElement('h3');
      title.className = 'h5 fw-bold mb-1';
      title.textContent = `Pedido ${formatOrderNumber(order.id)}`;
      const status = document.createElement('span');
      status.className = `badge ${order.estado_inventario === 'Confirmado' ? 'text-bg-success' : order.estado_inventario === 'Cancelado' ? 'text-bg-secondary' : 'text-bg-warning'}`;
      status.textContent = String(order.estado_inventario || 'Pendiente');
      header.append(title, status);
      card.appendChild(header);

      const metadata = document.createElement('div');
      metadata.className = 'order-admin-meta';
      const total = Number(order.total_dolares);
      const formattedTotal = currencyFormatter.format(Number.isFinite(total) ? total : 0);
      metadata.append(
        createMetaItem('Cliente', String(order.cliente || 'Cliente sin nombre'), 'order-admin-meta-customer'),
        createMetaItem('Vendedor', String(order.vendedor || 'N/D'), 'order-admin-meta-seller'),
        createMetaItem('Total del pedido', formattedTotal, 'order-admin-meta-total')
      );
      card.appendChild(metadata);

      const backorderDecisions = [];
      if (order.items.length) {
        const lines = document.createElement('div');
        lines.className = 'order-admin-lines';
        const tableWrap = document.createElement('div');
        tableWrap.className = 'order-admin-table-wrap';
        const table = document.createElement('table');
        table.className = 'table align-middle order-admin-table';
        const tableHead = document.createElement('thead');
        const headerRow = document.createElement('tr');
        ['Código', 'Producto', 'Cantidad', 'Existencia', 'Precio und.', 'Subtotal', 'Backorder'].forEach(label => {
          const cell = document.createElement('th');
          cell.scope = 'col';
          cell.textContent = label;
          headerRow.appendChild(cell);
        });
        tableHead.appendChild(headerRow);
        table.appendChild(tableHead);
        const tableBody = document.createElement('tbody');
        order.items.forEach(line => {
          const row = document.createElement('tr');
          const requested = Number(line.cantidad_pedida) || 0;
          const confirmed = Number(line.cantidad_confirmada) || 0;
          const backorder = Number(line.cantidad_backorder) || 0;
          const notApproved = Math.max(0, requested - confirmed - backorder);
          const product = state.products.find(candidate => String(candidate.codigo) === String(line.codigo));
          const stockValue = product && product.stock_actual != null && product.stock_actual !== ''
            ? Number(product.stock_actual)
            : null;
          const unitPrice = Number(line.precio_unitario);
          const formattedPrice = currencyFormatter.format(Number.isFinite(unitPrice) ? unitPrice : 0);
          const formattedSubtotal = currencyFormatter.format((Number.isFinite(unitPrice) ? unitPrice : 0) * requested);

          const codeCell = document.createElement('td');
          codeCell.className = 'order-admin-code';
          codeCell.textContent = String(line.codigo || '—');
          const productCell = document.createElement('td');
          productCell.className = 'order-admin-product';
          productCell.textContent = String(line.nombre || 'Sin descripción');
          const productMeta = document.createElement('span');
          productMeta.className = 'order-admin-product-meta';
          productMeta.textContent = [line.categoria, line.empaque].filter(Boolean).join(' · ');
          if (productMeta.textContent) productCell.appendChild(productMeta);
          const quantityCell = document.createElement('td');
          quantityCell.className = 'order-admin-quantity';
          quantityCell.textContent = String(requested);
          const stockCell = document.createElement('td');
          stockCell.className = 'order-admin-stock';
          stockCell.textContent = stockValue !== null && Number.isFinite(stockValue)
            ? `${stockValue} ${stockValue === 1 ? 'unidad' : 'unidades'}`
            : 'Sin dato';
          const priceCell = document.createElement('td');
          priceCell.className = 'order-admin-price';
          priceCell.textContent = formattedPrice;
          const subtotalCell = document.createElement('td');
          subtotalCell.className = 'order-admin-subtotal';
          subtotalCell.textContent = formattedSubtotal;
          const backorderCell = document.createElement('td');
          backorderCell.className = 'order-admin-backorder';
          if (order.estado_inventario === 'Pendiente') {
            const choice = document.createElement('label');
            choice.className = 'form-check';
            const checkbox = document.createElement('input');
            checkbox.className = 'form-check-input';
            checkbox.type = 'checkbox';
            checkbox.dataset.backorderItemId = String(line.id);
            const label = document.createElement('span');
            label.className = 'form-check-label';
            label.textContent = 'Aceptar faltante';
            choice.append(checkbox, label);
            backorderCell.appendChild(choice);
            backorderDecisions.push({ itemId: line.id, checkbox });
          } else {
            const quantityText = order.estado_inventario === 'Confirmado'
              ? `Confirmadas ${confirmed} · Backorder ${backorder}${notApproved ? ` · No aprobadas ${notApproved}` : ''}`
              : 'Pedido cancelado';
            backorderCell.className += ' small text-muted';
            backorderCell.textContent = quantityText;
          }
          row.append(codeCell, productCell, quantityCell, stockCell, priceCell, subtotalCell, backorderCell);
          tableBody.appendChild(row);
        });
        table.appendChild(tableBody);
        tableWrap.appendChild(table);
        lines.appendChild(tableWrap);
        card.appendChild(lines);
      } else {
        const legacy = document.createElement('p');
        legacy.className = 'small text-warning mb-3';
        legacy.textContent = 'Pedido anterior al control de inventario; no contiene líneas estructuradas y no se puede confirmar automáticamente.';
        card.appendChild(legacy);
      }

      const actions = document.createElement('div');
      actions.className = 'order-admin-actions';
      if (order.estado_inventario === 'Pendiente' && order.items.length) {
        const confirmButton = document.createElement('button');
        confirmButton.className = 'btn btn-primary btn-sm';
        confirmButton.type = 'button';
        confirmButton.textContent = 'Confirmar pedido';
        confirmButton.addEventListener('click', () => {
          const decisions = backorderDecisions.map(({ itemId, checkbox }) => ({
            itemId,
            aceptarBackorder: checkbox.checked
          }));
          confirmOrder(order, decisions);
        });
        actions.appendChild(confirmButton);
      }
      if (order.estado_inventario === 'Pendiente' || order.estado_inventario === 'Confirmado') {
        const cancelButton = document.createElement('button');
        cancelButton.className = 'btn btn-outline-danger btn-sm';
        cancelButton.type = 'button';
        cancelButton.textContent = 'Cancelar';
        cancelButton.addEventListener('click', () => cancelOrder(order));
        actions.appendChild(cancelButton);
      }
      if (actions.childElementCount) card.appendChild(actions);
      list.appendChild(card);
    });
  }

  async function confirmOrder(order, decisiones) {
    if (state.ordersBusy || !window.confirm(`¿Confirmar ${formatOrderNumber(order.id)} y reservar las unidades disponibles? Solo los faltantes marcados quedarán en backorder.`)) return;
    setOrdersBusy(true);
    setOrdersStatus('Confirmando pedido…', false);
    let confirmed = false;
    try {
      const result = await window.LimzaDB.confirmarPedidoInventarioConDecisiones(order.id, decisiones);
      confirmed = true;
      setOrdersStatus(
        `Pedido confirmado: ${result.unidades_confirmadas} unidades asignadas, ${result.unidades_backorder} en backorder aprobado y ${result.unidades_no_aprobadas} no aprobadas.`,
        false
      );
      if (!await loadProducts()) throw new Error('No se pudo actualizar el catálogo después de confirmar.');
      await refreshOrdersData();
      await refreshBackordersData();
    } catch (error) {
      setOrdersStatus(
        `${confirmed ? 'Pedido confirmado, pero no se pudo actualizar la vista: ' : 'No se pudo confirmar el pedido: '}${error.message}`,
        true
      );
    } finally {
      setOrdersBusy(false);
    }
  }

  async function cancelOrder(order) {
    if (state.ordersBusy || !window.confirm(`¿Cancelar ${formatOrderNumber(order.id)} y devolver las unidades asignadas al inventario?`)) return;
    setOrdersBusy(true);
    setOrdersStatus('Cancelando pedido…', false);
    let cancelled = false;
    try {
      await window.LimzaDB.cancelarPedidoInventario(order.id);
      cancelled = true;
      setOrdersStatus('Pedido cancelado; las unidades disponibles se liberaron y se asignaron por antigüedad a otros backorders.', false);
      if (!await loadProducts()) throw new Error('No se pudo actualizar el catálogo después de cancelar.');
      await refreshOrdersData();
      await refreshBackordersData();
    } catch (error) {
      setOrdersStatus(
        `${cancelled ? 'Pedido cancelado, pero no se pudo actualizar la vista: ' : 'No se pudo cancelar el pedido: '}${error.message}`,
        true
      );
    } finally {
      setOrdersBusy(false);
    }
  }

  function formatOrderNumber(id) {
    const value = String(id);
    return `ORD-${value.length < 4 ? value.padStart(4, '0') : value}`;
  }

  function setInventoryStatus(message, isError) {
    const status = byId('inventoryStatus');
    status.textContent = message;
    status.className = `alert ${message ? (isError ? 'alert-danger' : 'alert-success') : 'd-none'}`;
    status.hidden = !message;
  }

  function setOrdersStatus(message, isError) {
    const status = byId('ordersStatus');
    status.textContent = message;
    status.className = `alert ${message ? (isError ? 'alert-danger' : 'alert-success') : 'd-none'}`;
    status.hidden = !message;
  }

  function setBackordersStatus(message, isError) {
    const status = byId('backordersStatus');
    status.textContent = message;
    status.className = `alert ${message ? (isError ? 'alert-danger' : 'alert-success') : 'd-none'}`;
    status.hidden = !message;
  }

  function switchMode(mode) {
    if (state.busy || state.rateBusy || state.inventoryBusy || state.ordersBusy || state.backordersBusy || mode === state.mode) return;
    if (mode === 'add' && state.selected) resetEditor();
    state.mode = mode;
    updateModeView();
    if (mode === 'rate') loadRate();
    if (mode === 'inventory') loadInventory();
    if (mode === 'orders') loadOrders();
    if (mode === 'backorders') loadBackorders();
    if (mode === 'guides') {
      if (!window.LimzaGuias) {
        showAdminStatus('No se pudo cargar la sección Crear guías.', true);
      } else {
        window.LimzaGuias.initialize().catch(error => {
          showAdminStatus('No se pudo inicializar Crear guías: ' + error.message, true);
        });
      }
    }
  }

  function updateModeView() {
    const adding = state.mode === 'add';
    const editing = state.mode === 'edit';
    const managingInventory = state.mode === 'inventory';
    const managingOrders = state.mode === 'orders';
    const managingBackorders = state.mode === 'backorders';
    const managingRate = state.mode === 'rate';
    const managingGuides = state.mode === 'guides';
    const showEditor = adding || (editing && Boolean(state.selected));
    byId('addProductsButton').setAttribute('aria-pressed', String(adding));
    byId('editProductsButton').setAttribute('aria-pressed', String(editing));
    byId('inventoryManagementButton').setAttribute('aria-pressed', String(managingInventory));
    byId('ordersManagementButton').setAttribute('aria-pressed', String(managingOrders));
    byId('backordersManagementButton').setAttribute('aria-pressed', String(managingBackorders));
    byId('guidesManagementButton').setAttribute('aria-pressed', String(managingGuides));
    byId('rateSettingsButton').setAttribute('aria-pressed', String(managingRate));
    byId('inventorySection').hidden = !editing;
    byId('adminLayout').hidden = managingRate || managingInventory || managingOrders || managingBackorders || managingGuides;
    byId('adminLayout').classList.toggle('add-mode', adding);
    byId('editorContent').hidden = !showEditor;
    byId('editorEmptyState').hidden = !(editing && !state.selected);
    byId('inventoryManagementSection').hidden = !managingInventory;
    byId('ordersSection').hidden = !managingOrders;
    byId('backordersSection').hidden = !managingBackorders;
    byId('rateSection').hidden = !managingRate;
    byId('guiasSection').hidden = !managingGuides;
  }

  async function loadRate() {
    const requestVersion = ++state.rateLoadVersion;
    loadRateHistory();
    byId('rateCurrentValue').textContent = 'Consultando…';
    byId('rateCurrentDate').textContent = '';
    setRateStatus('Leyendo tasa desde Supabase…', false);
    try {
      const rate = await window.LimzaDB.obtenerTasaUsdt();
      if (requestVersion !== state.rateLoadVersion) return;
      byId('rateInput').value = String(rate.tasa);
      renderRate(rate.tasa, rate.actualizadoAt);
      setRateStatus('', false);
    } catch (error) {
      if (requestVersion !== state.rateLoadVersion) return;
      byId('rateCurrentValue').textContent = 'No disponible';
      setRateStatus('No se pudo leer la tasa: ' + error.message, true);
    }
  }

  async function saveRate(event) {
    event.preventDefault();
    if (state.rateBusy) return;
    const rate = Number(byId('rateInput').value);
    if (!Number.isFinite(rate) || rate <= 0) {
      setRateStatus('Ingresa una tasa válida mayor que cero.', true);
      return;
    }
    setRateBusy(true);
    try {
      const updated = await window.LimzaDB.actualizarTasaUsdt(rate);
      byId('rateInput').value = String(updated.tasa);
      renderRate(updated.tasa, updated.actualizadoAt);
      setRateStatus('Tasa guardada en Supabase. Se aplicará en las páginas al consultarla de nuevo.', false);
      await loadRateHistory();
    } catch (error) {
      setRateStatus('No se pudo guardar la tasa: ' + error.message, true);
    } finally {
      setRateBusy(false);
    }
  }

  function renderRate(rate, updatedAt) {
    const formattedRate = new Intl.NumberFormat('es-VE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(rate);
    byId('rateCurrentValue').textContent = `Bs. ${formattedRate}`;
    if (updatedAt) {
      const date = new Date(updatedAt);
      byId('rateCurrentDate').textContent = Number.isNaN(date.getTime())
        ? ''
        : `Actualizada: ${new Intl.DateTimeFormat('es-VE', { dateStyle: 'medium', timeStyle: 'short' }).format(date)}`;
    } else {
      byId('rateCurrentDate').textContent = '';
    }
  }

  async function loadRateHistory() {
    const requestVersion = ++state.historyLoadVersion;
    const button = byId('refreshRateHistoryButton');
    button.disabled = true;
    setRateHistoryStatus('Cargando historial…', false);
    try {
      const history = await window.LimzaDB.obtenerHistorialTasaUsdt(25);
      if (requestVersion !== state.historyLoadVersion) return;
      renderRateHistory(history);
      setRateHistoryStatus('', false);
    } catch (error) {
      if (requestVersion !== state.historyLoadVersion) return;
      byId('rateHistoryList').replaceChildren();
      setRateHistoryStatus('No se pudo cargar el historial: ' + error.message, true);
    } finally {
      if (requestVersion === state.historyLoadVersion) button.disabled = false;
    }
  }

  function renderRateHistory(history) {
    const list = byId('rateHistoryList');
    list.replaceChildren();
    if (!history.length) {
      const empty = document.createElement('p');
      empty.className = 'text-muted small mb-0';
      empty.textContent = 'Sin cambios por ahora.';
      list.appendChild(empty);
      return;
    }
    history.forEach(entry => {
      const item = document.createElement('article');
      item.className = 'rate-history-item';
      const values = document.createElement('span');
      values.className = 'rate-history-values';
      values.textContent = `Bs. ${formatHistoryRate(entry.valor_anterior)} → Bs. ${formatHistoryRate(entry.valor_nuevo)}`;
      const meta = document.createElement('span');
      meta.className = 'rate-history-meta';
      const date = new Date(entry.cambiado_at);
      const dateText = Number.isNaN(date.getTime())
        ? 'Fecha no disponible'
        : new Intl.DateTimeFormat('es-VE', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
      meta.textContent = `${dateText} · ${String(entry.cambiado_por_email || '').trim() || 'Cambio administrativo'}`;
      item.append(values, meta);
      list.appendChild(item);
    });
  }

  function formatHistoryRate(value) {
    const rate = Number(String(value).replace(',', '.'));
    return Number.isFinite(rate)
      ? new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(rate)
      : String(value);
  }

  function setRateHistoryStatus(message, isError) {
    const status = byId('rateHistoryStatus');
    status.textContent = message;
    status.className = `small mb-2 ${isError ? 'text-danger' : 'text-muted'}`;
  }

  function setRateBusy(busy) {
    state.rateBusy = busy;
    byId('rateInput').disabled = busy;
    byId('saveRateButton').disabled = busy;
    updateBusyControls();
    byId('saveRateButton').innerHTML = busy
      ? '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Guardando…'
      : '<i class="bi bi-check2-circle me-1" aria-hidden="true"></i>Guardar tasa';
  }

  function setInventoryBusy(busy) {
    state.inventoryBusy = busy;
    updateBusyControls();
    byId('inventoryMovementForm').querySelectorAll('input, select, button').forEach(field => {
      field.disabled = busy;
    });
    byId('inventorySearch').disabled = busy;
    byId('inventoryRows').querySelectorAll('input, button').forEach(field => {
      field.disabled = busy;
    });
  }

  function setOrdersBusy(busy) {
    state.ordersBusy = busy;
    updateBusyControls();
    byId('refreshOrdersButton').disabled = busy;
    byId('ordersList').querySelectorAll('button, input').forEach(control => {
      control.disabled = busy;
    });
  }

  function setBackordersBusy(busy) {
    state.backordersBusy = busy;
    updateBusyControls();
    byId('refreshBackordersButton').disabled = busy;
  }

  function setRateStatus(message, isError) {
    const status = byId('rateStatus');
    status.textContent = message;
    status.className = `small mb-3 ${isError ? 'text-danger' : 'text-muted'}`;
  }

  function makePlaceholder() {
    const placeholder = document.createElement('span');
    placeholder.className = 'product-placeholder';
    placeholder.setAttribute('aria-hidden', 'true');
    const icon = document.createElement('i');
    icon.className = 'bi bi-image';
    placeholder.appendChild(icon);
    return placeholder;
  }

  function editProduct(product) {
    state.selected = product;
    state.pendingImage = null;
    state.removeImage = false;
    byId('editorTitle').textContent = 'Editar artículo';
    byId('deleteProductButton').hidden = false;
    byId('productCode').value = String(product.codigo || '');
    byId('productCode').readOnly = true;
    byId('productPrice').value = String(product.precio_venta ?? '');
    byId('productName').value = String(product.producto || '');
    byId('productBrand').value = String(product.marca || '');
    byId('productSubcategory').value = String(product.subcategoria || '');
    byId('productListName').value = String(product.lista || 'MULTIMARCAS');
    byId('productOrder').value = product.orden === null || product.orden === undefined ? '' : String(product.orden);
    byId('productPublication').value = String(product.publicacion || 'SI').toUpperCase() === 'NO' ? 'NO' : 'SI';
    byId('productInitialStockField').hidden = true;
    byId('productImage').value = '';
    updateProductImageName('');
    displayPreview(product.imagen || '');
    byId('removeImageButton').hidden = !product.imagen;
    updateModeView();
    renderProducts();
  }

  function resetEditor() {
    state.selected = null;
    state.pendingImage = null;
    state.removeImage = false;
    byId('productForm').reset();
    byId('productCode').readOnly = false;
    byId('productListName').value = 'MULTIMARCAS';
    byId('productPublication').value = 'SI';
    byId('productInitialStock').value = '0';
    byId('productInitialStockField').hidden = false;
    byId('editorTitle').textContent = 'Nuevo artículo';
    byId('deleteProductButton').hidden = true;
    byId('productImage').value = '';
    updateProductImageName('');
    byId('removeImageButton').hidden = true;
    displayPreview('');
    updateModeView();
    showAdminStatus('', false);
    renderProducts();
  }

  async function selectImage(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) {
      updateProductImageName('');
      return;
    }
    updateProductImageName(file.name);
    event.target.value = '';
    if (file.size > MAX_SOURCE_IMAGE_SIZE) {
      updateProductImageName('');
      showAdminStatus('La imagen original supera el límite de 25 MB.', true);
      return;
    }

    state.pendingImage = null;
    state.removeImage = false;
    const existingImage = state.selected ? String(state.selected.imagen || '') : '';
    displayPreview(existingImage);
    byId('removeImageButton').hidden = !existingImage;
    showAdminStatus('Optimizando imagen y convirtiéndola a WebP…', false);
    setImageProcessing(true);
    try {
      const webpFile = await convertImageToWebp(file);
      state.pendingImage = webpFile;
      state.removeImage = false;
      displayPreview(URL.createObjectURL(webpFile));
      byId('removeImageButton').hidden = false;
      showAdminStatus(`Imagen lista en WebP: ${formatFileSize(file.size)} → ${formatFileSize(webpFile.size)}.`, false);
    } catch (error) {
      event.target.value = '';
      updateProductImageName('');
      showAdminStatus(error.message || 'No se pudo optimizar la imagen.', true);
    } finally {
      setImageProcessing(false);
    }
  }

  async function convertImageToWebp(file) {
    const image = await decodeImage(file);
    const width = image.width || image.naturalWidth;
    const height = image.height || image.naturalHeight;
    if (!width || !height) {
      if (typeof image.close === 'function') image.close();
      throw new Error('El archivo seleccionado no contiene una imagen válida.');
    }

    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
    const canvas = document.createElement('canvas');
    let outputWidth = Math.max(1, Math.round(width * scale));
    let outputHeight = Math.max(1, Math.round(height * scale));
    try {
      let blob = null;
      while (true) {
        canvas.width = outputWidth;
        canvas.height = outputHeight;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('El navegador no pudo preparar la imagen para optimizarla.');
        context.drawImage(image, 0, 0, outputWidth, outputHeight);
        for (const quality of [WEBP_QUALITY, 0.8, 0.7, 0.6, 0.5, 0.4]) {
          blob = await new Promise((resolve, reject) => {
            try {
              canvas.toBlob(resolve, 'image/webp', quality);
            } catch (error) {
              reject(error);
            }
          });
          if (!blob || blob.type !== 'image/webp') {
            throw new Error('Este navegador no puede convertir imágenes a WebP. Prueba con una versión actualizada.');
          }
          if (blob.size <= MAX_IMAGE_SIZE) break;
        }
        if (blob.size <= MAX_IMAGE_SIZE) break;
        const largestSide = Math.max(outputWidth, outputHeight);
        if (largestSide <= MIN_IMAGE_DIMENSION) {
          throw new Error('No se pudo reducir la imagen a menos de 500 KB. Prueba con otra imagen.');
        }
        const reduction = Math.max(
          MIN_IMAGE_DIMENSION / largestSide,
          Math.min(0.85, Math.sqrt(MAX_IMAGE_SIZE / blob.size) * 0.9)
        );
        outputWidth = Math.max(1, Math.floor(outputWidth * reduction));
        outputHeight = Math.max(1, Math.floor(outputHeight * reduction));
      }
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'imagen';
      return new File([blob], `${baseName}.webp`, { type: 'image/webp', lastModified: Date.now() });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      if (typeof image.close === 'function') image.close();
    }
  }

  async function decodeImage(file) {
    let bitmapError = null;
    if (typeof window.createImageBitmap === 'function') {
      try {
        return await window.createImageBitmap(file);
      } catch (error) {
        bitmapError = error;
      }
    }

    try {
      return await loadImageElement(file);
    } catch (error) {
      const detail = bitmapError && bitmapError.message ? ` (${bitmapError.message})` : '';
      throw new Error(`El navegador no puede leer este formato de imagen. Prueba con JPG, PNG o WebP${detail}.`);
    }
  }

  function loadImageElement(file) {
    const url = URL.createObjectURL(file);
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('No se pudo decodificar la imagen seleccionada.'));
      };
      image.src = url;
    });
  }

  function formatFileSize(bytes) {
    return bytes < 1024 * 1024
      ? `${Math.max(1, Math.round(bytes / 1024))} KB`
      : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function removeSelectedImage() {
    state.pendingImage = null;
    state.removeImage = true;
    byId('productImage').value = '';
    updateProductImageName('');
    displayPreview('');
    byId('removeImageButton').hidden = true;
  }

  function updateProductImageName(name) {
    const nameElement = byId('productImageName');
    const fileName = String(name || '');
    nameElement.textContent = fileName || 'Ningún archivo seleccionado';
    nameElement.title = fileName;
  }

  function displayPreview(url) {
    if (state.previewUrl && state.previewUrl.startsWith('blob:')) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = url;
    const preview = byId('photoPreview');
    preview.replaceChildren();
    if (!url) {
      const text = document.createElement('span');
      const icon = document.createElement('i');
      icon.className = 'bi bi-image me-1';
      icon.setAttribute('aria-hidden', 'true');
      text.append(icon, document.createTextNode('Sin foto seleccionada'));
      preview.appendChild(text);
      return;
    }
    const image = document.createElement('img');
    image.src = url;
    image.alt = 'Vista previa de la foto del artículo';
    preview.appendChild(image);
  }

  async function saveProduct(event) {
    event.preventDefault();
    if (state.busy || state.imageProcessing) return;
    const code = byId('productCode').value.trim();
    const name = byId('productName').value.trim();
    const price = Number(byId('productPrice').value);
    const initialStock = Number(byId('productInitialStock').value);
    if (!code || !name || !Number.isFinite(price) || price < 0) {
      showAdminStatus('Completa el código, la descripción y un precio válido.', true);
      return;
    }
    if (!state.selected && (!Number.isSafeInteger(initialStock) || initialStock < 0 || initialStock > 1000000)) {
      showAdminStatus('La existencia inicial debe ser un número entero entre 0 y 1.000.000.', true);
      byId('productInitialStock').focus();
      return;
    }

    setBusy(true);
    let uploadedPath = '';
    let oldImagePath = '';
    let cleanupWarning = '';
    try {
      if (!state.selected) {
        const { error: schemaError } = await db.from(TABLE).select('stock_actual').limit(1);
        if (schemaError) {
          throw new Error('Aplica supabase-inventario.sql en Supabase para asignar la existencia inicial al crear productos.');
        }
      }

      const oldImage = state.selected ? String(state.selected.imagen || '') : '';
      let imageUrl = state.removeImage ? '' : oldImage;
      oldImagePath = storagePathFromPublicUrl(oldImage);
      if (state.pendingImage) {
        if (state.pendingImage.type !== 'image/webp') {
          throw new Error('La foto no se convirtió correctamente a WebP. Selecciónala de nuevo.');
        }
        if (state.pendingImage.size > MAX_IMAGE_SIZE) {
          throw new Error('La foto optimizada supera el límite máximo de 500 KB.');
        }
        uploadedPath = `products/${createId()}.webp`;
        const { error: uploadError } = await db.storage
          .from(STORAGE_BUCKET)
          .upload(uploadedPath, state.pendingImage, { contentType: 'image/webp', upsert: false });
        if (uploadError) throw new Error('No se pudo subir la foto: ' + uploadError.message);
        const { data } = db.storage.from(STORAGE_BUCKET).getPublicUrl(uploadedPath);
        imageUrl = data.publicUrl;
      }

      const formData = {
        codigo: code,
        producto: name,
        precio_venta: price,
        lista: byId('productListName').value.trim() || 'MULTIMARCAS',
        marca: byId('productBrand').value.trim() || 'General',
        subcategoria: byId('productSubcategory').value.trim(),
        imagen: imageUrl,
        publicacion: byId('productPublication').value,
        orden: byId('productOrder').value === '' ? null : Number(byId('productOrder').value)
      };
      if (!state.selected) formData.stock_actual = initialStock;
      const request = state.selected
        ? db.from(TABLE).update(formData).eq('codigo', state.selected.codigo).select('codigo').single()
        : db.from(TABLE).insert([formData]);
      const { error } = await request;
      if (error) throw new Error('No se pudo guardar el artículo: ' + error.message);

      if (oldImagePath && (state.removeImage || state.pendingImage)) {
        const { error: removeError } = await db.storage.from(STORAGE_BUCKET).remove([oldImagePath]);
        if (removeError) {
          console.error('No se pudo limpiar la foto anterior:', removeError);
          cleanupWarning = ' No se pudo eliminar la foto anterior del almacenamiento: ' + removeError.message;
        }
      }
      const message = state.selected ? 'Artículo actualizado correctamente.' : 'Artículo agregado correctamente.';
      resetEditor();
      if (await loadProducts()) showAdminStatus(message + cleanupWarning, Boolean(cleanupWarning));
    } catch (error) {
      if (uploadedPath) {
        const { error: cleanupError } = await db.storage.from(STORAGE_BUCKET).remove([uploadedPath]);
        if (cleanupError) console.error('No se pudo limpiar la foto nueva tras fallar el guardado:', cleanupError);
      }
      showAdminStatus(error.message || 'No se pudo guardar el artículo.', true);
    } finally {
      setBusy(false);
    }
  }

  async function deleteProduct() {
    if (!state.selected || state.busy) return;
    const product = state.selected;
    if (!window.confirm(`¿Eliminar "${product.producto}" (${product.codigo})? Esta acción no se puede deshacer.`)) return;
    setBusy(true);
    try {
      const { error } = await db.from(TABLE).delete().eq('codigo', product.codigo).select('codigo').single();
      if (error) throw new Error('No se pudo eliminar el artículo: ' + error.message);
      const path = storagePathFromPublicUrl(product.imagen);
      let warning = '';
      if (path) {
        const { error: removeError } = await db.storage.from(STORAGE_BUCKET).remove([path]);
        if (removeError) {
          console.error('No se pudo eliminar la foto del almacenamiento:', removeError);
          warning = ' El artículo se eliminó, pero no se pudo borrar su foto almacenada: ' + removeError.message;
        }
      }
      resetEditor();
      if (await loadProducts()) showAdminStatus('Artículo eliminado correctamente.' + warning, Boolean(warning));
    } catch (error) {
      showAdminStatus(error.message || 'No se pudo eliminar el artículo.', true);
    } finally {
      setBusy(false);
    }
  }

  function storagePathFromPublicUrl(value) {
    if (!value) return '';
    try {
      const url = new URL(value);
      const prefix = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
      if (!url.pathname.startsWith(prefix)) return '';
      return url.pathname.slice(prefix.length).split('/').map(part => decodeURIComponent(part)).join('/');
    } catch (error) {
      return '';
    }
  }

  function createId() {
    return window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function setBusy(busy) {
    state.busy = busy;
    updateBusyControls();
  }

  function setImageProcessing(processing) {
    state.imageProcessing = processing;
    updateBusyControls();
  }

  function updateBusyControls() {
    const modeLocked = state.busy || state.imageProcessing || state.rateBusy || state.inventoryBusy || state.ordersBusy || state.backordersBusy;
    const productLocked = state.busy || state.imageProcessing;
    byId('addProductsButton').disabled = modeLocked;
    byId('editProductsButton').disabled = modeLocked;
    byId('inventoryManagementButton').disabled = modeLocked;
    byId('ordersManagementButton').disabled = modeLocked;
    byId('backordersManagementButton').disabled = modeLocked;
    byId('rateSettingsButton').disabled = modeLocked;
    byId('lowStockAlertButton').disabled = modeLocked;
    byId('lowStockFilterButton').disabled = state.inventoryBusy;
    byId('productSearch').disabled = productLocked;
    byId('productList').querySelectorAll('button').forEach(button => {
      button.disabled = productLocked;
    });
    byId('productForm').querySelectorAll('input, textarea, select').forEach(field => {
      field.disabled = productLocked;
    });
    byId('saveProductButton').disabled = productLocked;
    byId('deleteProductButton').disabled = productLocked;
    byId('newProductButton').disabled = productLocked;
    byId('cancelEditButton').disabled = productLocked;
    byId('rateInput').disabled = state.rateBusy;
    byId('saveRateButton').disabled = state.rateBusy;
    byId('inventoryMovementForm').querySelectorAll('input, select, button').forEach(field => {
      field.disabled = state.inventoryBusy;
    });
    byId('inventorySearch').disabled = state.inventoryBusy;
    byId('inventoryRows').querySelectorAll('input, button').forEach(field => {
      field.disabled = state.inventoryBusy;
    });
    byId('refreshOrdersButton').disabled = state.ordersBusy;
    byId('ordersList').querySelectorAll('button').forEach(button => {
      button.disabled = state.ordersBusy;
    });
    byId('refreshBackordersButton').disabled = state.backordersBusy;
    byId('saveProductButton').innerHTML = state.busy
      ? '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Guardando…'
      : state.imageProcessing
        ? '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Optimizando foto…'
        : '<i class="bi bi-check2-circle me-1" aria-hidden="true"></i>Guardar artículo';
  }

  function setLoginStatus(message, isError) {
    const status = byId('loginStatus');
    status.textContent = message;
    status.className = `small mb-3 ${isError ? 'text-danger' : 'text-muted'}`;
  }

  function showAdminStatus(message, isError) {
    const status = byId('adminStatus');
    status.textContent = message;
    status.className = `alert ${message ? (isError ? 'alert-danger' : 'alert-success') : 'd-none'}`;
    status.hidden = !message;
  }
})();
