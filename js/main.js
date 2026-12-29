/**
 * Punto de entrada: crea el juego, la UI del inventario y arranca el loop.
 */
const canvas = document.getElementById('game');
const game = new Game(canvas);
const inventory = new InventoryUI(game); // se abre/cierra con la tecla E
const debug = new DebugUI(game);         // panel de debug: reloj y tiempo (TAB)

window.addEventListener('keydown', (e) => {
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'KeyP') {
    game.spawnEnemiesEnabled = !game.spawnEnemiesEnabled;
  }
});

game.start();
