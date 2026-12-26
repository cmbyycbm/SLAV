// Example plugin: a panel, a keyboard command and a per-frame hook.
export default {
  id: 'example.turntable',
  name: 'Turntable',
  setup(slav) {
    let on = false;
    const app = slav.app;
    slav.addCommand({ id: 'example.turntable', title: 'Turntable camera', key: 'T', run: () => { on = !on; app.bus.emit('ui'); } });
    slav.onPose(dt => {
      if (!on) return;
      const { camera, controls } = app.view, p = camera.position, t = controls.target, a = dt * 0.4, x = p.x - t.x, z = p.z - t.z;
      p.x = t.x + x * Math.cos(a) - z * Math.sin(a); p.z = t.z + x * Math.sin(a) + z * Math.cos(a);
    });
    slav.addPanel({
      id: 'example.turntable', icon: 'loop', title: 'Turntable', order: 60,
      render(host) { const b = document.createElement('button'); b.textContent = on ? 'Stop turning' : 'Start turning'; b.onclick = () => { on = !on; app.bus.emit('ui'); }; host.append(b); },
    });
  },
};
