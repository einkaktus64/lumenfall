import { Application, Graphics } from 'pixi.js';

async function boot(): Promise<void> {
  const app = new Application();
  // PixiJS v8: try WebGPU first, fall back to WebGL automatically.
  await app.init({
    resizeTo: window,
    antialias: true,
    background: 0x05060a,
    preference: 'webgpu',
  });

  const host = document.getElementById('app');
  if (host) host.appendChild(app.canvas);

  const g = new Graphics();
  g.rect(60, 60, 120, 120).fill(0x00ffcc);
  g.circle(220, 220, 40).fill(0xff00aa);
  app.stage.addChild(g);

  const boot = document.getElementById('boot');
  if (boot) boot.remove();

  console.log('Lumenfall boot ok, renderer:', app.renderer.type);
}

void boot();