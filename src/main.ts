import { App } from './app/App';

async function boot(): Promise<void> {
  const host = document.getElementById('app');
  if (!host) throw new Error('#app host element missing');
  const app = await App.start(host);
  // Expose for debugging in the console.
  (window as unknown as Record<string, unknown>)['lumenfall'] = app;
  document.getElementById('boot')?.remove();
}

boot().catch((err: unknown) => {
  console.error('Lumenfall failed to start:', err);
  const boot = document.getElementById('boot');
  if (boot) boot.textContent = 'Failed to start — please reload.';
});
