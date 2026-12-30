import { Viewer } from 'mapillary-js';
import { DEMO_START_ID, DemoProvider } from './demo-provider.js';
import { Game } from './game.js';
import { parseLatLng } from './geo.js';
import { findImageNear } from './imagery.js';

const $ = (selector) => document.querySelector(selector);
const form = $('#start');
const status = $('#status');
const hud = {
  height: $('#height'), heightOut: $('#heightOut'), crowdToggle: $('#crowdToggle'),
  stats: $('#stats'), hint: $('#hint'), forward: $('#fwd'), back: $('#back'),
};

try { $('#token').value = localStorage.getItem('mapillaryToken') ?? ''; } catch {}

async function begin(makeViewer, findImageId, onSuccess) {
  form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  status.textContent = 'Loading…';
  let viewer;
  try {
    viewer = makeViewer();
    await new Game(viewer, hud).start(await findImageId());
    onSuccess?.();
    form.hidden = true;
    $('#hud').hidden = false;
  } catch (error) {
    viewer?.remove();
    form.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    status.textContent = error.message;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const token = $('#token').value.trim();
  const text = $('#place').value.trim();
  const coords = parseLatLng(text);
  begin(
    () => new Viewer({ accessToken: token, container: 'viewer', component: { cover: false } }),
    async () => (coords ? findImageNear(token, coords) : text),
    () => { try { localStorage.setItem('mapillaryToken', token); } catch {} },
  );
});

$('#demo').addEventListener('click', () => {
  begin(
    () => new Viewer({
      container: 'viewer', dataProvider: new DemoProvider(), component: { cover: false },
    }),
    async () => DEMO_START_ID,
  );
});
