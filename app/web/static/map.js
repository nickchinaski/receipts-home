// The map. Two ways of drawing it, behind the same few functions:
//  - Kakao's own map, when the server has a Kakao JavaScript key: the phone fetches it straight from Kakao.
//  - A small map written here, whose picture squares come from the app's own server (which keeps copies
//    of OpenStreetMap's), so the phone talks to nobody but your own server. Used when there is no key, and whenever
//    Kakao can't be reached.
import { h } from './util.js';
import { icon } from './icons.js';

const TILE = 256;
const MIN_ZOOM = 4;
const MAX_ZOOM = 18;
// Kakao counts the other way round: its level 3 shows about what zoom 17 shows here.
const KAKAO_MIN_ZOOM = 6;
const KAKAO_MAX_ZOOM = 19;
const KAKAO_WAIT = 6000;

const worldX = (lon, zoom) => ((lon + 180) / 360) * TILE * 2 ** zoom;
function worldY(lat, zoom) {
  const rad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * TILE * 2 ** zoom;
}
const lonOf = (x, zoom) => (x / (TILE * 2 ** zoom)) * 360 - 180;
function latOf(y, zoom) {
  const n = Math.PI - (2 * Math.PI * y) / (TILE * 2 ** zoom);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

// ---------- Kakao's map program, fetched once and only when a map is first opened ----------

let kakaoKey = '';
let kakaoLoading = null;
let kakaoFailedAt = 0;

export function setKakaoKey(key) { kakaoKey = /^[A-Za-z0-9]{10,64}$/.test(key || '') ? key : ''; }

function loadKakao() {
  if (!kakaoKey || Date.now() - kakaoFailedAt < 60000) return Promise.reject(new Error('Kakao map: off'));
  if (!kakaoLoading) {
    kakaoLoading = new Promise((resolve, reject) => {
      const giveUp = setTimeout(() => reject(new Error('Kakao map: no answer')), KAKAO_WAIT);
      const start = () => {
        try { window.kakao.maps.load(() => { clearTimeout(giveUp); resolve(window.kakao.maps); }); } catch (problem) { clearTimeout(giveUp); reject(problem); }
      };
      if (window.kakao && window.kakao.maps && window.kakao.maps.load) { start(); return; }
      const script = document.createElement('script');
      script.referrerPolicy = 'origin'; // Kakao only answers the sites registered for the key
      script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${kakaoKey}&autoload=false`;
      script.onload = start;
      script.onerror = () => { clearTimeout(giveUp); script.remove(); reject(new Error('Kakao map: refused')); };
      document.head.append(script);
    });
    kakaoLoading.catch((problem) => { kakaoLoading = null; kakaoFailedAt = Date.now(); console.warn(`${problem.message}. Using the OpenStreetMap map instead.`); });
  }
  return kakaoLoading;
}

// createMap(element, { lat, lon, zoom }) → { setView, fit, center, project, setMarkers, me, source, onmove, onfail, onlocate }
export function createMap(el, { lat = 37.5665, lon = 126.978, zoom = 12 } = {}) {
  const tilesLayer = h('div.map-tiles');
  const kakaoHost = h('div.map-kakao', { hidden: true });
  const markerLayer = h('div.map-markers');
  const zoomIn = h('button', { type: 'button', 'aria-label': 'Zoom in' }, icon('plus', 20));
  const zoomOut = h('button', { type: 'button', 'aria-label': 'Zoom out' }, icon('minus', 20));
  el.classList.add('map');
  // "Where am I": the phone's own position, asked only on a tap and never sent to the server.
  const meDot = h('div.map-marker', { hidden: true }, h('span.map-me'));
  const meLayer = h('div.map-markers', meDot);
  const locateBtn = h('button.map-locate', { type: 'button', 'aria-label': 'Show where I am' }, icon('locate', 22));
  const noteBox = h('p.map-note', { role: 'status', hidden: true });
  const credit = h('a.map-credit', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, '© OpenStreetMap contributors');
  el.append(tilesLayer, kakaoHost, meLayer, markerLayer, h('div.map-zoom', zoomIn, zoomOut), locateBtn, noteBox, credit);

  const view = { lat, lon, zoom };
  const tiles = new Map();
  let markers = [];
  let loaded = 0;
  let failed = 0;
  let mePos = null;
  let asking = false;
  let noteTimer;
  // 'wait' while Kakao's map is being fetched, then 'kakao', or 'osm' for the map drawn here.
  let engine = kakaoKey ? 'wait' : 'osm';
  let lib = null; // Kakao's map program, once fetched
  let kk = null; // the Kakao map itself
  let overlays = [];
  let meOverlay = null;
  let quiet = false;

  // Where a place is on the screen right now, in pixels from the map's top left corner.
  const project = (pLat, pLon) => {
    if (kk) { const p = kk.getProjection().containerPointFromCoords(new lib.LatLng(pLat, pLon)); return { x: p.x, y: p.y }; }
    return {
      x: worldX(pLon, view.zoom) - worldX(view.lon, view.zoom) + el.clientWidth / 2,
      y: worldY(pLat, view.zoom) - worldY(view.lat, view.zoom) + el.clientHeight / 2,
    };
  };
  const api = {
    onmove: null, onfail: null, onlocate: null, ontap: null, setView, fit, project, setMarkers, redraw: draw,
    center: () => ({ lat: view.lat, lon: view.lon, zoom: view.zoom }), me: () => mePos, source: () => engine,
  };

  function draw() {
    if (engine !== 'osm') return;
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (!width || !height) return;
    const cx = worldX(view.lon, view.zoom);
    const cy = worldY(view.lat, view.zoom);
    const left = cx - width / 2;
    const top = cy - height / 2;
    const count = 2 ** view.zoom;
    const wanted = new Set();
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height) / TILE); ty += 1) {
      if (ty < 0 || ty >= count) continue;
      for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width) / TILE); tx += 1) {
        const wrapped = ((tx % count) + count) % count;
        const key = `${view.zoom}/${wrapped}/${ty}/${tx}`;
        wanted.add(key);
        let img = tiles.get(key);
        if (!img) {
          img = h('img', { alt: '', draggable: 'false' });
          img.addEventListener('load', () => { loaded += 1; img.classList.add('in'); });
          img.addEventListener('error', () => { failed += 1; img.remove(); if (!loaded && failed === 4 && api.onfail) api.onfail(); });
          img.src = `/api/tiles/${view.zoom}/${wrapped}/${ty}.png`;
          tiles.set(key, img);
          tilesLayer.append(img);
        }
        img.style.transform = `translate(${Math.round(tx * TILE - left)}px, ${Math.round(ty * TILE - top)}px)`;
      }
    }
    for (const [key, img] of tiles) if (!wanted.has(key)) { img.remove(); tiles.delete(key); }
    if (mePos) meDot.style.transform = `translate(${Math.round(worldX(mePos.lon, view.zoom) - left)}px, ${Math.round(worldY(mePos.lat, view.zoom) - top)}px)`;
    for (const m of markers) {
      m.el.style.transform = `translate(${Math.round(worldX(m.lon, view.zoom) - left)}px, ${Math.round(worldY(m.lat, view.zoom) - top)}px)`;
    }
  }

  function moved() { draw(); if (api.onmove) api.onmove(api.center()); }

  const zoomRange = () => (engine === 'osm' ? [MIN_ZOOM, MAX_ZOOM] : [KAKAO_MIN_ZOOM, KAKAO_MAX_ZOOM]);

  function setView(newLat, newLon, newZoom = view.zoom) {
    const [least, most] = zoomRange();
    view.lat = Math.max(-85, Math.min(85, newLat));
    view.lon = newLon;
    view.zoom = Math.max(least, Math.min(most, Math.round(newZoom)));
    if (kk) {
      quiet = true;
      try { kk.setLevel(20 - view.zoom); kk.setCenter(new lib.LatLng(view.lat, view.lon)); } finally { quiet = false; }
    }
    moved();
  }

  // Shows all the points with some room around them.
  function fit(points, { padding = 48, maxZoom = 15 } = {}) {
    if (!points.length) return;
    const width = Math.max(el.clientWidth - padding * 2, 80);
    const height = Math.max(el.clientHeight - padding * 2, 80);
    const lats = points.map((p) => p.lat);
    const lons = points.map((p) => p.lon);
    let z = maxZoom;
    for (; z > MIN_ZOOM; z -= 1) {
      const w = worldX(Math.max(...lons), z) - worldX(Math.min(...lons), z);
      const tall = worldY(Math.min(...lats), z) - worldY(Math.max(...lats), z);
      if (w <= width && tall <= height) break;
    }
    const midY = (worldY(Math.min(...lats), z) + worldY(Math.max(...lats), z)) / 2;
    setView(latOf(midY, z), (Math.min(...lons) + Math.max(...lons)) / 2, z);
  }

  // On Kakao's map each marker is handed to Kakao, which keeps it on its spot while the map moves.
  function pinOverlays() {
    for (const o of overlays) o.setMap(null);
    overlays = markers.map((m) => {
      m.el.style.transform = '';
      return new lib.CustomOverlay({ map: kk, position: new lib.LatLng(m.lat, m.lon), content: m.el, xAnchor: 0, yAnchor: 0, zIndex: Number(m.el.style.zIndex) || 2 });
    });
  }

  function pinMe() {
    if (!kk || !mePos) return;
    if (meOverlay) meOverlay.setMap(null);
    meDot.style.transform = '';
    meOverlay = new lib.CustomOverlay({ map: kk, position: new lib.LatLng(mePos.lat, mePos.lon), content: meDot, xAnchor: 0, yAnchor: 0, zIndex: 1 });
  }

  function setMarkers(list) {
    markers = list;
    if (kk) pinOverlays();
    else if (engine === 'osm') { markerLayer.replaceChildren(...list.map((m) => m.el)); draw(); }
  }

  function panBy(dx, dy) {
    const x = worldX(view.lon, view.zoom) - dx;
    const y = worldY(view.lat, view.zoom) - dy;
    view.lon = lonOf(x, view.zoom);
    view.lat = Math.max(-85, Math.min(85, latOf(y, view.zoom)));
    moved();
  }

  // Zooms one step, keeping the place under the finger (or the middle) where it is.
  function zoomBy(step, px = el.clientWidth / 2, py = el.clientHeight / 2) {
    if (kk) { kk.setLevel(kk.getLevel() - step, { animate: true }); return; }
    if (engine !== 'osm') return;
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom + step));
    if (next === view.zoom) return;
    const offX = px - el.clientWidth / 2;
    const offY = py - el.clientHeight / 2;
    const anchorLon = lonOf(worldX(view.lon, view.zoom) + offX, view.zoom);
    const anchorLat = latOf(worldY(view.lat, view.zoom) + offY, view.zoom);
    view.zoom = next;
    view.lon = lonOf(worldX(anchorLon, next) - offX, next);
    view.lat = latOf(worldY(anchorLat, next) - offY, next);
    moved();
  }

  // One finger drags, two fingers pinch, a double tap zooms in. (Kakao's map looks after its own fingers.)
  const fingers = new Map();
  let pinch = 0;
  let lastTap = 0;
  let travelled = 0;
  // One tap tells the app which spot was touched. It waits a moment, in case a second tap makes it a zoom.
  let tapTimer = 0;
  const tapSoon = (lat, lon) => {
    clearTimeout(tapTimer);
    if (api.ontap) tapTimer = setTimeout(() => { if (api.ontap) api.ontap({ lat, lon }); }, 340);
  };
  const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  el.addEventListener('pointerdown', (e) => {
    if (engine !== 'osm' || e.target.closest('.map-zoom, .map-locate, .map-note, .map-credit, .map-marker')) return;
    el.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    travelled = 0;
    if (fingers.size === 2) pinch = spread();
  });
  el.addEventListener('pointermove', (e) => {
    const finger = fingers.get(e.pointerId);
    if (!finger) return;
    const dx = e.clientX - finger.x;
    const dy = e.clientY - finger.y;
    finger.x = e.clientX;
    finger.y = e.clientY;
    if (fingers.size === 1) { travelled += Math.abs(dx) + Math.abs(dy); panBy(dx, dy); }
    else if (fingers.size === 2 && pinch > 0) {
      const now = spread();
      const [a, b] = [...fingers.values()];
      const box = el.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - box.left;
      const my = (a.y + b.y) / 2 - box.top;
      if (now > pinch * 1.5) { zoomBy(1, mx, my); pinch = now; }
      else if (now < pinch / 1.5) { zoomBy(-1, mx, my); pinch = now; }
    }
  });
  const lift = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    pinch = 0;
    if (fingers.size === 0 && travelled < 8 && e.type === 'pointerup') {
      const now = Date.now();
      if (now - lastTap < 320) {
        const box = el.getBoundingClientRect();
        clearTimeout(tapTimer);
        zoomBy(1, e.clientX - box.left, e.clientY - box.top);
        lastTap = 0;
      } else {
        lastTap = now;
        const box = el.getBoundingClientRect();
        tapSoon(latOf(worldY(view.lat, view.zoom) + e.clientY - box.top - el.clientHeight / 2, view.zoom),
          lonOf(worldX(view.lon, view.zoom) + e.clientX - box.left - el.clientWidth / 2, view.zoom));
      }
    }
  };
  el.addEventListener('pointerup', lift);
  el.addEventListener('pointercancel', lift);
  el.addEventListener('wheel', (e) => {
    if (engine !== 'osm') return;
    e.preventDefault();
    const box = el.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1 : -1, e.clientX - box.left, e.clientY - box.top);
  }, { passive: false });
  zoomIn.addEventListener('click', () => zoomBy(1));
  zoomOut.addEventListener('click', () => zoomBy(-1));

  function note(text) {
    clearTimeout(noteTimer);
    noteBox.textContent = text;
    noteBox.hidden = !text;
    if (text) noteTimer = setTimeout(() => { noteBox.hidden = true; }, 8000);
  }
  locateBtn.addEventListener('click', () => {
    if (!navigator.geolocation) { note("This browser can't share a location."); return; }
    if (asking) return;
    asking = true;
    locateBtn.classList.add('busy');
    navigator.geolocation.getCurrentPosition((found) => {
      asking = false;
      locateBtn.classList.remove('busy');
      locateBtn.classList.add('on');
      mePos = { lat: found.coords.latitude, lon: found.coords.longitude };
      meDot.hidden = false;
      note('');
      pinMe();
      setView(mePos.lat, mePos.lon, Math.max(view.zoom, 16));
      if (api.onlocate) api.onlocate(mePos);
    }, (problem) => {
      asking = false;
      locateBtn.classList.remove('busy');
      note(problem.code === 1
        ? "Location is switched off for this app. Allow it in the browser's site settings, then tap again."
        : "Your position couldn't be found. Try again near a window or outdoors.");
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });

  // The map drawn here, with OpenStreetMap's pictures by way of the server.
  function startOwn() {
    if (engine === 'osm') return;
    engine = 'osm';
    view.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom));
    markerLayer.replaceChildren(...markers.map((m) => m.el));
    moved();
  }

  // Kakao's map, started as soon as its program has arrived and the map has a size on the screen.
  function startKakao() {
    if (kk || engine !== 'wait' || !lib || !el.clientWidth || !el.clientHeight) return;
    try {
      view.zoom = Math.max(KAKAO_MIN_ZOOM, Math.min(KAKAO_MAX_ZOOM, view.zoom));
      kakaoHost.hidden = false;
      kk = new lib.Map(kakaoHost, { center: new lib.LatLng(view.lat, view.lon), level: 20 - view.zoom });
    } catch (problem) {
      console.warn(`Kakao map: ${problem.message}. Using the OpenStreetMap map instead.`);
      kk = null;
      kakaoHost.hidden = true;
      startOwn();
      return;
    }
    engine = 'kakao';
    el.classList.add('kakao');
    tilesLayer.hidden = true;
    credit.hidden = true;
    const follow = () => {
      if (quiet) return;
      const c = kk.getCenter();
      view.lat = c.getLat();
      view.lon = c.getLng();
      view.zoom = 20 - kk.getLevel();
      if (api.onmove) api.onmove(api.center());
    };
    lib.event.addListener(kk, 'center_changed', follow);
    lib.event.addListener(kk, 'zoom_changed', follow);
    lib.event.addListener(kk, 'click', (e) => tapSoon(e.latLng.getLat(), e.latLng.getLng()));
    lib.event.addListener(kk, 'dblclick', () => clearTimeout(tapTimer));
    pinOverlays();
    pinMe();
    if (api.onmove) api.onmove(api.center());
  }

  if ('ResizeObserver' in window) {
    new ResizeObserver(() => {
      if (kk) {
        quiet = true;
        try { kk.relayout(); kk.setCenter(new lib.LatLng(view.lat, view.lon)); } finally { quiet = false; }
        if (api.onmove) api.onmove(api.center());
      } else if (engine === 'wait') startKakao();
      else draw();
    }).observe(el);
  }
  if (engine === 'wait') {
    loadKakao().then((maps) => { lib = maps; requestAnimationFrame(startKakao); }, startOwn);
    // If the map still has no size by then (a sheet that is opening), the size watcher above starts it.
  } else requestAnimationFrame(draw);
  return api;
}
