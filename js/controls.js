/**
 * Motor de controles: teclado y ratón.
 * Guarda el estado (no depende de la lógica del juego).
 */
class Controls {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouseButtons = new Set();
    this.mouse = { x: canvas.width / 2, y: 0 };

    // Handlers enlazados para poder retirarlos después
    this._onKeyDown = (e) => {
      // No bloquear teclas al escribir en inputs (nombre del arma en la UI)
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
      this.keys.add(e.code);
      // Bloquear atajos nativos del navegador mientras se juega (Ctrl+W, etc.)
      // Nota: algunos atajos del navegador no son cancelables por seguridad.
      e.preventDefault();
    };
    this._onKeyUp = (e) => {
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
      this.keys.delete(e.code);
      e.preventDefault();
    };
    this._onMouseMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      // Escala píxeles CSS → píxeles del canvas: el canvas puede estar
      // reducido por CSS para caber en la ventana (16:9 en cualquier
      // pantalla), y el juego trabaja en coordenadas internas 1280×720
      const scaleX = rect.width ? this.canvas.width / rect.width : 1;
      const scaleY = rect.height ? this.canvas.height / rect.height : 1;
      this.mouse.x = (e.clientX - rect.left) * scaleX;
      this.mouse.y = (e.clientY - rect.top) * scaleY;
    };
    this._onMouseDown = (e) => {
      this.mouseButtons.add(e.button);
      // botón central: evitar autoscroll del navegador
      if (e.button === 1) e.preventDefault();
    };
    this._onMouseUp = (e) => this.mouseButtons.delete(e.button);
    this._onContextMenu = (e) => e.preventDefault();
    this._onBlur = () => {
      this.keys.clear();
      this.mouseButtons.clear();
    };
  }

  /** Empieza a escuchar eventos. */
  attach() {
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    this.canvas.addEventListener('mousemove', this._onMouseMove);
    this.canvas.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
    return this;
  }

  /** Deja de escuchar eventos. */
  detach() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this.canvas.removeEventListener('mousemove', this._onMouseMove);
    this.canvas.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    return this;
  }

  /** ¿Está pulsada la tecla? (usa e.code: 'KeyW', 'ArrowLeft'...) */
  isKeyDown(code) {
    return this.keys.has(code);
  }

  /** ¿Está pulsado el botón del ratón? (0 = izquierdo, 1 = medio, 2 = derecho) */
  isMouseDown(button = 0) {
    return this.mouseButtons.has(button);
  }

  /** Vector normalizado desde un punto hacia el ratón. */
  aimVectorFrom(x, y) {
    const dx = this.mouse.x - x;
    const dy = this.mouse.y - y;
    const len = Math.hypot(dx, dy);
    if (len === 0) return { x: 0, y: 0, angle: 0 };
    return { x: dx / len, y: dy / len, angle: Math.atan2(dy, dx) };
  }
}
