(() => {
  const TABLE = 'catalogo';
  const STORAGE_BUCKET = 'catalogo-productos';
  const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
  const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const db = window.LimzaDB && window.LimzaDB.client;
  const byId = id => document.getElementById(id);
  const state = {
    products: [],
    selected: null,
    pendingImage: null,
    removeImage: false,
    previewUrl: '',
    busy: false
  };

  if (!db) {
    setLoginStatus('No se pudo inicializar Supabase. Revisa la configuración del proyecto.', true);
    return;
  }

  byId('loginForm').addEventListener('submit', signIn);
  byId('logoutButton').addEventListener('click', signOut);
  byId('newProductButton').addEventListener('click', resetEditor);
  byId('cancelEditButton').addEventListener('click', resetEditor);
  byId('deleteProductButton').addEventListener('click', deleteProduct);
  byId('productForm').addEventListener('submit', saveProduct);
  byId('productSearch').addEventListener('input', renderProducts);
  byId('productImage').addEventListener('change', selectImage);
  byId('removeImageButton').addEventListener('click', removeSelectedImage);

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
  }

  async function signOut() {
    const { error } = await db.auth.signOut();
    if (error) showAdminStatus('No se pudo cerrar sesión: ' + error.message, true);
  }

  function showLogin() {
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
    renderProducts();
    return true;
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
    byId('productImage').value = '';
    displayPreview(product.imagen || '');
    byId('removeImageButton').hidden = !product.imagen;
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
    byId('editorTitle').textContent = 'Nuevo artículo';
    byId('deleteProductButton').hidden = true;
    byId('productImage').value = '';
    byId('removeImageButton').hidden = true;
    displayPreview('');
    showAdminStatus('', false);
    renderProducts();
  }

  function selectImage(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      event.target.value = '';
      showAdminStatus('Formato no permitido. Selecciona una foto JPG, PNG o WebP.', true);
      return;
    }
    if (file.size > MAX_IMAGE_SIZE) {
      event.target.value = '';
      showAdminStatus('La foto supera el límite de 8 MB.', true);
      return;
    }
    state.pendingImage = file;
    state.removeImage = false;
    displayPreview(URL.createObjectURL(file));
    byId('removeImageButton').hidden = false;
    showAdminStatus('', false);
  }

  function removeSelectedImage() {
    state.pendingImage = null;
    state.removeImage = true;
    byId('productImage').value = '';
    displayPreview('');
    byId('removeImageButton').hidden = true;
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
    if (state.busy) return;
    const code = byId('productCode').value.trim();
    const name = byId('productName').value.trim();
    const price = Number(byId('productPrice').value);
    if (!code || !name || !Number.isFinite(price) || price < 0) {
      showAdminStatus('Completa el código, la descripción y un precio válido.', true);
      return;
    }

    setBusy(true);
    let uploadedPath = '';
    let oldImagePath = '';
    let cleanupWarning = '';
    try {
      const oldImage = state.selected ? String(state.selected.imagen || '') : '';
      let imageUrl = state.removeImage ? '' : oldImage;
      oldImagePath = storagePathFromPublicUrl(oldImage);
      if (state.pendingImage) {
        const extension = state.pendingImage.type === 'image/png' ? 'png' : state.pendingImage.type === 'image/webp' ? 'webp' : 'jpg';
        uploadedPath = `products/${createId()}.${extension}`;
        const { error: uploadError } = await db.storage
          .from(STORAGE_BUCKET)
          .upload(uploadedPath, state.pendingImage, { contentType: state.pendingImage.type, upsert: false });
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
    byId('productSearch').disabled = busy;
    byId('productList').querySelectorAll('button').forEach(button => {
      button.disabled = busy;
    });
    byId('productForm').querySelectorAll('input, textarea, select').forEach(field => {
      field.disabled = busy;
    });
    byId('saveProductButton').disabled = busy;
    byId('deleteProductButton').disabled = busy;
    byId('newProductButton').disabled = busy;
    byId('cancelEditButton').disabled = busy;
    byId('saveProductButton').innerHTML = busy
      ? '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Guardando…'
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
