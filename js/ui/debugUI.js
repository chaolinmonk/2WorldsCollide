/**
 * DebugUI: panel de depuración (se abre/cierra con TAB).
 *
 * Contiene el reloj del ciclo día/noche y controles para cambiar el
 * tiempo: slider horario, salto ±1 h, atajos (07:00 / 19:00 / 12:00 /
 * 00:00) y pausa del reloj.
 *
 * El juego NO se pausa al abrir el panel: el reloj sigue corriendo para
 * poder ver los cambios en vivo.
 */
class DebugUI {
  constructor(game) {
    this.game = game;
    this.isOpen = false;
    this._dragging = false; // true mientras se arrastra el slider
    this._raf = null;

    this.root = document.createElement('div');
    this.root.id = 'debug-panel';
    this.root.className = 'debug-panel hidden';
    document.body.appendChild(this.root);
    this._build();

    window.addEventListener('keydown', (e) => this._onKeyDown(e));
  }

  _build() {
    this.root.innerHTML = `
      <div class="dbg-head">
        <span>🔧 DEBUG</span>
        <button class="inv-btn" data-act="close">TAB ✕</button>
      </div>

      <div class="dbg-block">
        <div class="debug-title">Reloj</div>
        <div class="dbg-clock">
          <span id="dbg-time">07:00</span>
          <span id="dbg-phase" class="dbg-phase day">DÍA</span>
        </div>
        <div class="dbg-coords">
          Día <b id="dbg-day">0</b> · spawn <b id="dbg-rate">0.00</b>/s
        </div>
        <div class="dbg-hint">
          24 h de juego = 20 min reales (1 h = 50 s).<br>
          Día 07:00–19:00 (10 min) · Noche 19:00–07:00 (10 min).<br>
          Spawn: máx. a las 00:00 · mín. a las 12:00 · crece cada día.
        </div>
      </div>

      <div class="dbg-block">
        <div class="debug-title">Cambiar tiempo</div>
        <input type="range" id="dbg-slider" min="0" max="24" step="0.1" value="7">
        <div class="dbg-row">
          <button class="inv-btn" data-act="-1">−1 h</button>
          <button class="inv-btn" data-act="+1">+1 h</button>
          <button class="inv-btn" data-act="day">🌅 07:00</button>
          <button class="inv-btn" data-act="night">🌙 19:00</button>
        </div>
        <div class="dbg-row">
          <button class="inv-btn" data-act="noon">☀ 12:00</button>
          <button class="inv-btn" data-act="midnight">🌑 00:00</button>
          <button class="inv-btn" data-act="pause" id="dbg-pause">⏸ Pausar reloj</button>
        </div>
      </div>

      <div class="dbg-block">
        <div class="debug-title">Multijugador</div>
        <button class="inv-btn" data-act="ff" id="dbg-ff">🔥 Fuego amigo: OFF</button>
        <div class="dbg-hint">
          ON → las balas de un jugador dañan a los demás jugadores.<br>
          Nunca dañan a quien disparó (eso es <b>selfDamage</b>).<br>
          Sincronizado con la sala: el servidor es autoritativo.
        </div>
      </div>

      <div class="dbg-block">
        <div class="debug-title">Fondos (JSON)</div>
        <div id="dbg-bg-status" class="dbg-hint">…</div>
        <div class="dbg-coords">
          🖱 ratón → x: <b id="dbg-mouse">0</b> · altura: <b id="dbg-mouse-h">0</b>
        </div>
        <div class="dbg-hint">
          Valores para placements en js/backgrounds/default.json:<br>
          x = izquierda · y = altura sobre el fondo de pantalla<br>
          (0 = suelo, sube ↑) medida con la cámara en el suelo.<br>
          speed &lt; 1 → parallax: la capa se deriva sola al subir.
        </div>
      </div>
    `;

    this.elTime = this.root.querySelector('#dbg-time');
    this.elPhase = this.root.querySelector('#dbg-phase');
    this.elDay = this.root.querySelector('#dbg-day');
    this.elRate = this.root.querySelector('#dbg-rate');
    this.elSlider = this.root.querySelector('#dbg-slider');
    this.elPause = this.root.querySelector('#dbg-pause');
    this.elBgStatus = this.root.querySelector('#dbg-bg-status');
    this.elMouse = this.root.querySelector('#dbg-mouse');
    this.elMouseH = this.root.querySelector('#dbg-mouse-h');
    this.elFF = this.root.querySelector('#dbg-ff');

    this.root.addEventListener('click', (e) => this._onClick(e));

    // Slider: al arrastrarlo fija la hora del juego
    this.elSlider.addEventListener('input', () => {
      this._dragging = true;
      this.game.setTime(parseFloat(this.elSlider.value));
      this.sync();
    });
    // Al soltar (change en el range / pointerup global) vuelve a seguir el reloj
    this.elSlider.addEventListener('change', () => { this._dragging = false; });
    window.addEventListener('pointerup', () => { this._dragging = false; });
  }

  // ----------------------------------------------------------- apertura

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  open() {
    this.isOpen = true;
    this.root.classList.remove('hidden');
    this.sync();
    this._loop();
  }

  close() {
    this.isOpen = false;
    this.root.classList.add('hidden');
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
  }

  /** Actualiza el panel en vivo mientras esté abierto. */
  _loop() {
    if (!this.isOpen) return;
    this.sync();
    this._raf = requestAnimationFrame(() => this._loop());
  }

  // ----------------------------------------------------------- eventos

  _onKeyDown(e) {
    const tag = e.target && e.target.tagName;
    // No robar TAB dentro de los inputs del panel (permite navegarlos)
    if (e.code === 'Tab') {
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.repeat) return; // auto-repetición: solo alterna una vez
      e.preventDefault(); // evita que el navegador mueva el foco
      this.toggle();
    } else if (e.code === 'Escape' && this.isOpen) {
      this.close();
    }
  }

  _onClick(e) {
    const act = e.target && e.target.getAttribute && e.target.getAttribute('data-act');
    if (!act) return;
    const g = this.game;
    switch (act) {
      case 'close':   this.close(); break;
      case '-1':      g.setTime(g.timeOfDay - 1); break;
      case '+1':      g.setTime(g.timeOfDay + 1); break;
      case 'day':     g.setTime(7); break;
      case 'night':   g.setTime(19); break;
      case 'noon':    g.setTime(12); break;
      case 'midnight':g.setTime(0); break;
      case 'pause':   g.timeRunning = !g.timeRunning; break;
      case 'ff':      g.friendlyFire = !g.friendlyFire; break;
    }
    this.sync();
  }

  // ------------------------------------------------------------ pintado

  sync() {
    const g = this.game;
    const h = Math.floor(g.timeOfDay);
    const m = Math.floor((g.timeOfDay - h) * 60);
    this.elTime.textContent =
      String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');

    const night = g.isNight;
    this.elPhase.textContent = night ? 'NOCHE' : 'DÍA';
    this.elPhase.className = 'dbg-phase ' + (night ? 'night' : 'day');

    // Día transcurrido y spawn rate actual (máx. 00:00, mín. 12:00)
    if (this.elDay) {
      this.elDay.textContent = g.day | 0;
      if (this.elRate) this.elRate.textContent = g.enemySpawnRate().toFixed(2);
    }

    // El slider sigue al reloj salvo mientras el usuario lo arrastra
    if (!this._dragging) this.elSlider.value = g.timeOfDay;

    this.elPause.textContent = g.timeRunning
      ? '⏸ Pausar reloj'
      : '▶ Reanudar reloj';

    // Fuego amigo: estado del toggle (la red lo confirma vía snapshot)
    if (this.elFF) {
      const ff = !!g.friendlyFire;
      this.elFF.textContent = '🔥 Fuego amigo: ' + (ff ? 'ON' : 'OFF');
      this.elFF.classList.toggle('inv-btn-on', ff);
    }

    // Estado del JSON de fondos: si usa el fallback, el JSON no se leyó
    // (file:// o JSON inválido) y NO se aplican tus ediciones
    const bg = g.background;
    if (this.elBgStatus && bg) {
      if (bg.usingFallback) {
        this.elBgStatus.className = 'debug-warn';
        this.elBgStatus.textContent =
          '⚠ JSON no leído → fallback embebido. Ediciones en ' +
          (bg.jsonPath || 'default.json') + ' NO se aplican (¿file:// o JSON inválido?).';
      } else {
        this.elBgStatus.className = 'dbg-ok';
        this.elBgStatus.textContent = '✓ ' + (bg.jsonPath || 'default.json') + ' cargado';
      }
    }

    // Ratón en valores de placement (x + altura desde el suelo)
    if (this.elMouse && g.mouseWorld) {
      const mw = g.mouseWorld;
      const worldH = g.worldHeight || 2880;
      this.elMouse.textContent = Math.round(mw.x);
      if (this.elMouseH) this.elMouseH.textContent = Math.round(worldH - mw.y);
    }
  }
}
