/**
 * InventoryUI: overlay del inventario (se abre/cierra con la tecla E).
 *
 * Estructura (panel 1280×720 sobre el canvas):
 * - Fila superior (30%):
 *     - Columna 1 (30%): arma seleccionada (icono = número 1-9), nombre y botón Equipar
 *     - Columna 2 (70%): secuencia del arma (12 slots) + fila aparte de
 *       MEJORAS (UPGRADE_SLOTS slots, solo items kind 'upgrade')
 * - Fila inferior (70%):
 *     - Columna 1: lista de armas (clic = seleccionar para editar) + "+" para crear
 *     - Columna 2: biblioteca con scroll vertical y 5 columnas de slots
 * - Columna DEBUG (al lado del panel, solo lectura): muestra los items
 *   del arma como string y la cadena de triggers que se ejecutará.
 *
 * Interacción: clic en ítem de la biblioteca → queda seleccionado →
 * clic en un slot del arma para colocarlo. La secuencia RECHAZA las
 * mejoras (tienen sus propios slots); los slots de mejora solo aceptan
 * mejoras. Clic en slot ocupado (sin ítem seleccionado) lo vacía;
 * clic derecho también lo vacía.
 */
function weaponSpritePreview(w) {
  const sheetId = w && w.spriteSheet;
  if (!sheetId) return esc(w ? w.icon : '-');
  const sheet = (typeof SPRITES !== 'undefined' && SPRITES.get) ? SPRITES.get(sheetId) : null;
  const img = sheet && sheet.def && sheet.def.image;
  if (!img) return esc(w.icon || '?');
  const idleFrame = 1;
  const fw = (sheet.def.frameWidth || 32);
  const fh = (sheet.def.frameHeight || 32);
  const cols = sheet.def.columns || 4;
  const fx = (idleFrame % cols) * fw;
  const fy = Math.floor(idleFrame / cols) * fh;
  return '<div style="width:' + fw + 'px;height:' + fh + 'px;background-image:url(\'' + img + '\');background-position:-' + fx + 'px -' + fy + 'px;image-rendering:pixelated;margin:0 auto;"></div>';
}

class InventoryUI {
  constructor(game) {
    this.game = game;
    this.isOpen = false;
    this.selectedItem = null; // ítem de la biblioteca a colocar

    this.root = document.createElement('div');
    this.root.id = 'inventory';
    this.root.className = 'inventory hidden';
    document.body.appendChild(this.root);

    // Delegación de eventos (sobrevive a los re-renderizados)
    this.root.addEventListener('click', (e) => this._onClick(e));
    this.root.addEventListener('change', (e) => this._onChange(e));
    this.root.addEventListener('contextmenu', (e) => this._onContextMenu(e));
    window.addEventListener('keydown', (e) => this._onKeyDown(e));

    this.render();
  }

  // ----------------------------------------------------------- apertura

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  open() {
    this.isOpen = true;
    this.game.paused = true; // el juego se pausa mientras se edita
    this.render();
    this.root.classList.remove('hidden');
  }

  close() {
    this.isOpen = false;
    this.game.paused = false;
    this.selectedItem = null;
    this.root.classList.add('hidden');
  }

  // --------------------------------------------------------- eventos

  _onKeyDown(e) {
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return; // no robar la "e" al escribir
    if (e.code === 'KeyE') {
      e.preventDefault();
      this.toggle();
    } else if (e.code === 'Escape' && this.isOpen) {
      this.close();
    }
  }

  _onClick(e) {
    // Clic fuera del panel (fondo oscuro) -> cerrar
    if (e.target === this.root) {
      this.close();
      return;
    }

    const el = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;

    const g = this.game;
    const action = el.dataset.action;

    switch (action) {
      case 'select-weapon': {
        const id = Number(el.dataset.id);
        g.selectedWeapon = g.weapons.find((w) => w.id === id) || null;
        this.render();
        break;
      }

      case 'create-weapon':
        if (g.createWeapon()) this.render();
        break;

      case 'equip':
        if (g.selectedWeapon) {
          g.equipWeapon(g.selectedWeapon);
          this.render();
        }
        break;

      case 'library': {
        const item = ARSENAL_BY_ID.get(el.dataset.id);
        if (!item) break;
        // clic en el mismo ítem lo deselecciona
        this.selectedItem = this.selectedItem === item ? null : item;
        this.render();
        break;
      }

      case 'slot': {
        const w = g.selectedWeapon;
        if (!w) break;
        // Asegurar que el arma tenga slots inicializados
        if (!w.slots) w.slots = new Array(WEAPON_SLOTS).fill(null);
        const i = Number(el.dataset.i);
        if (this.selectedItem) {
          // Las mejoras NO van en la secuencia: tienen sus propios slots
          if (this.selectedItem.kind === 'upgrade') break;
          w.slots[i] = this.selectedItem; // colocar (reemplaza si estaba ocupado)
        } else if (w.slots[i]) {
          w.slots[i] = null; // devolver al vaciar
        }
        g.refreshWeapon(w);
        this.render();
        break;
      }

      case 'upgrade-slot': {
        const w = g.selectedWeapon;
        if (!w) break;
        // Asegurar que el arma tenga upgradeSlots inicializados
        if (!w.upgradeSlots) w.upgradeSlots = new Array(UPGRADE_SLOTS).fill(null);
        const i = Number(el.dataset.i);
        if (this.selectedItem && this.selectedItem.kind === 'upgrade') {
          w.upgradeSlots[i] = this.selectedItem; // solo mejoras aquí
        } else if (w.upgradeSlots[i]) {
          w.upgradeSlots[i] = null; // vaciar (o ítem que no es mejora)
        }
        g.refreshWeapon(w);
        this.render();
        break;
      }
    }
  }

  _onContextMenu(e) {
    const el = e.target && e.target.closest
      ? e.target.closest('[data-action="slot"], [data-action="upgrade-slot"]')
      : null;
    if (!el) return;
    e.preventDefault();
    const w = this.game.selectedWeapon;
    if (!w) return;
    const i = Number(el.dataset.i);
    const arr = el.dataset.action === 'upgrade-slot' ? w.upgradeSlots : w.slots;
    if (arr[i]) {
      arr[i] = null;
      this.game.refreshWeapon(w);
      this.render();
    }
  }

  _onChange(e) {
    const el = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'rename') {
      const w = this.game.selectedWeapon;
      if (w) {
        const name = el.value.trim();
        if (name) w.name = name; // sin re-render para no perder el foco
      }
      return;
    }
    if (action === 'weapon-sprite') {
      const w = this.game.selectedWeapon;
      if (!w) return;
      w.spriteSheet = el.value || null;
      if (this.game.equippedWeapon === w && this.game.equipWeapon) this.game.equipWeapon(w, w.ownerPlayer || this.game.player);
      this.render();
      if (typeof netSendWeaponEdit === 'function') netSendWeaponEdit(w);
      return;
    }
  }

  // ----------------------------------------------------------- render

  render() {
    const g = this.game;
    const w = g.selectedWeapon;
    const equipped = g.equippedWeapon;
    const maxWeapons = g.weapons.length >= 9;

    // Fila superior, columna 2a: secuencia (modificadores ANTES de la bala)
    const editSlots = Array.from({ length: WEAPON_SLOTS }, (_, i) => {
      const item = w && w.slots ? w.slots[i] : null;
      const cls = slotKindClass(item);
      const title = item ? item.name : 'Slot vacío: elige un ítem de la biblioteca';
      return `<div class="slot ${cls}" data-action="slot" data-i="${i}" title="${esc(title)}">${esc(item ? item.icon : '')}</div>`;
    }).join('');

    // Fila superior, columna 2b: slots de MEJORAS aparte (solo 'upgrade')
    const upgradeSlots = Array.from({ length: UPGRADE_SLOTS }, (_, i) => {
      const item = w && w.upgradeSlots ? w.upgradeSlots[i] : null;
      const cls = slotKindClass(item);
      const title = item ? item.name : 'Slot de mejora vacío: solo items de mejora (azul)';
      return `<div class="slot ${cls}" data-action="upgrade-slot" data-i="${i}" title="${esc(title)}">${esc(item ? item.icon : '')}</div>`;
    }).join('');

    // Fila inferior, columna 1: armas
    const weaponSlots = [
      `<div class="slot create ${maxWeapons ? 'disabled' : ''}" data-action="create-weapon" title="${maxWeapons ? 'Máximo 9 armas' : 'Crear arma nueva'}">+</div>`,
      ...g.weapons.map((x) => `
        <div class="slot weapon-slot ${x === w ? 'selected' : ''} ${x === equipped ? 'equipped' : ''}"
             data-action="select-weapon" data-id="${x.id}" title="${esc(x.name)}${x === equipped ? ' (equipada)' : ''}">${x.spriteSheet ? weaponSpritePreview(x) : x.icon}</div>`)
    ].join('');

    // Fila inferior, columna 2: biblioteca (5 columnas con scroll)
    const librarySlots = ARSENAL_ITEMS.map((item) => `
      <div class="slot ${slotKindClass(item)} ${this.selectedItem === item ? 'selected' : ''}"
           data-action="library" data-id="${item.id}" title="${esc(item.name)}">${esc(item.icon)}</div>`).join('');

    this.root.innerHTML = `
      <div class="inventory-panel">
        <div class="inv-edit-row">
          <div class="inv-weapon-col">
            <div class="slot weapon-slot big ${w === equipped ? 'equipped' : ''}" title="${esc(w ? w.name : '')}">${w ? (w.spriteSheet ? weaponSpritePreview(w) : esc(w.icon)) : '-'}</div>
            <input class="inv-name" data-action="rename" maxlength="14" placeholder="Nombre del arma"
                   value="${esc(w ? w.name : '')}" ${w ? '' : 'disabled'}>
            <select class="inv-name" data-action="weapon-sprite" ${w ? '' : 'disabled'} title="Sprite del arma (debug)">
              <option value="" ${!w || !w.spriteSheet ? 'selected' : ''}>(sin sprite)</option>
              <option value="weapon" ${w && w.spriteSheet === 'weapon' ? 'selected' : ''}>weapon</option>
              <option value="enchanted-nail" ${w && w.spriteSheet === 'enchanted-nail' ? 'selected' : ''}>enchanted-nail</option>
            </select>
            <button class="inv-btn" data-action="equip" ${!w || w === equipped ? 'disabled' : ''}>
              ${w === equipped ? '✓ Equipada' : 'Equipar'}
            </button>
          </div>
          <div class="inv-slots-col">
            <div class="inv-slots-block">
              <div class="inv-label">Secuencia: [behaviour] [×N] [trigger] → bala <span class="hint">— los modificadores van ANTES de la bala; sin 'bala' no dispara</span></div>
              <div class="inv-row">${editSlots}</div>
              <div class="inv-label">Mejoras <span class="hint">— slots aparte: solo items de mejora</span></div>
              <div class="inv-row">${upgradeSlots}</div>
            </div>
          </div>
        </div>
        <div class="inv-bottom">
          <div class="inv-weapons">
            <div class="inv-label">Armas (${g.weapons.length}/9)</div>
            <div class="inv-grid">${weaponSlots}</div>
          </div>
          <div class="inv-library">
            <div class="inv-label">Biblioteca <span class="hint">— clic para seleccionar · E para cerrar</span></div>
            <div class="inv-grid">${librarySlots}</div>
          </div>
        </div>
      </div>
      <div class="debug-col">
        <div class="inv-label">DEBUG <span class="hint">— solo lectura</span></div>
        <div class="debug-block">
          <div class="debug-title">Items del arma (string)</div>
          <div class="debug-text">${esc(debugItemsString(w))}</div>
        </div>
        <div class="debug-block">
          <div class="debug-title">Mejoras</div>
          <div class="debug-text">${esc(debugUpgradesString(w))}</div>
        </div>
        <div class="debug-block">
          <div class="debug-title">Cadena que ejecutará</div>
          <div class="debug-text">${esc(w ? w.chainSummary || '(sin cadena)' : '(sin arma)')}</div>
          ${w && !w.hasBullet ? '<div class="debug-warn">⚠ sin bala: no dispara</div>' : ''}
        </div>
        <div class="debug-block">
          <div class="debug-title">Árbol de triggers</div>
          <pre class="debug-tree">${esc(debugTriggerTree(w))}</pre>
        </div>
      </div>`;
  }
}

/** Clase de color de slot según el tipo de item de la biblioteca.
 *  Cadena (bala/trigger/×N) = ámbar, behaviour = violeta,
 *  balas con props físicas (PD/ML) = verde, mejoras = azul. */
function slotKindClass(item) {
  if (!item) return '';
  if (item.kind === 'behaviour') return 'filled-behaviour';
  if (item.kind === 'property') return 'filled-property';
  // Bala especial (Pared/Melee): mismas props físicas → mismo verde
  if (item.kind === 'bullet' && item.props) return 'filled-property';
  return item.kind === 'upgrade' ? 'filled-upgrade' : 'filled-ammo';
}

/** Escapa texto para usarlo dentro de atributos/HTML. */
function esc(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Items de la secuencia como string legible: "● | CT | ×9 | ML". */
function debugItemsString(w) {
  if (!w || !w.slots) return '(sin arma seleccionada)';
  const parts = w.slots.filter(Boolean).map((it) => {
    if (it.kind === 'multi') return '×' + it.count;
    return it.icon || it.id;
  });
  return parts.length ? parts.join(' | ') : '(vacío)';
}

/** Mejoras (upgradeSlots) como string: "💪 | 🛡". */
function debugUpgradesString(w) {
  if (!w || !w.upgradeSlots) return '(sin mejoras)';
  const parts = w.upgradeSlots.filter(Boolean).map((it) => it.icon || it.id);
  return parts.length ? parts.join(' | ') : '(vacío)';
}

/** Árbol de triggers anidado (indentado) para el panel de debug. */
function debugTriggerTree(w) {
  if (!w || !w.triggers || !w.triggers.length) return '(sin triggers)';
  const render = (triggers, depth) => {
    const pad = '  '.repeat(depth);
    return triggers
      .map((t) => {
        const label = t.type === 'timer' ? `⏱ ${t.time}s` : 'contacto';
        const count = t.count > 1 ? ` ×${t.count}` : ' ×1';
        const extras = [];
        if (t.behaviour) extras.push('behaviour');
        if (t.props) extras.push('props');
        const extraStr = extras.length ? ` [${extras.join(', ')}]` : '';
        const line = `${pad}${label}${count}${extraStr}`;
        const kids = t.children && t.children.length
          ? render(t.children, depth + 1)
          : '';
        return kids ? `${line}\n${kids}` : line;
      })
      .join('\n');
  };
  return render(w.triggers, 0);
}
