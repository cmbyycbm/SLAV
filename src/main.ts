import './ui/style.css';
import { App } from './app';
import { installDemo } from './demo/demo';
import { buildShell } from './ui/shell';
import { h } from './ui/dom';

const root = document.getElementById('app')!;
try {
  const shell = buildShell(root), app = new App(shell.host); shell.attach(app); (window as any).slav = app;
  await app.start(installDemo); navigator.storage?.persist?.().catch(() => {});
} catch (e) { console.error(e); root.replaceChildren(h('p', { style: 'padding:24px' }, `The viewer could not start: ${(e as Error).message}. It needs WebGL 2 and a current browser.`)); }
