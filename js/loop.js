/**
 * Game loop: gestiona requestAnimationFrame y calcula el delta time
 * (en segundos), con tope máximo para evitar saltos tras perder foco.
 */
class GameLoop {
  constructor({ update, draw, maxDelta = 0.05 }) {
    this.update = update; // update(dt)
    this.draw = draw;     // draw()
    this.maxDelta = maxDelta;
    this.running = false;
    this._lastTime = 0;
    this._rafId = null;
    this._tick = (now) => {
      if (!this.running) return;
      let dt = (now - this._lastTime) / 1000;
      this._lastTime = now;
      if (dt > this.maxDelta) dt = this.maxDelta;

      this.update(dt);
      this.draw();

      this._rafId = requestAnimationFrame(this._tick);
    };
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._lastTime = performance.now();
    this._rafId = requestAnimationFrame(this._tick);
  }

  stop() {
    this.running = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }
}
