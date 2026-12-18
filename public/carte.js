// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Les seules images demandées par le navigateur proviennent du serveur Terrain.
const CarteTournee = (() => {
  const valid = (p) =>
    Number.isFinite(p?.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p?.lng) && Math.abs(p.lng) <= 180;
  const esc = (text) =>
    String(text ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  const round = (n) => Math.round(n * 10) / 10;
  const xy = (p) => `${round(p.x)},${round(p.y)}`;
  const key = (name) => name.trim().toLocaleLowerCase('fr');

  // Pixels du fond Web Mercator, origine au nord-ouest de la matrice de tuiles.
  const world = (zoom) => 256 * 2 ** zoom;
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const wrap = (n, length) => ((n % length) + length) % length;
  function project({ lat, lng }, zoom) {
    const size = world(zoom);
    const phi = (clamp(lat, -85.05112878, 85.05112878) * Math.PI) / 180;
    return {
      x: ((lng + 180) * size) / 360,
      y: clamp(((1 - Math.asinh(Math.tan(phi)) / Math.PI) * size) / 2, 0, size),
    };
  }
  function unproject({ x, y }, zoom) {
    const size = world(zoom);
    return {
      lng: (wrap(x, size) * 360) / size - 180,
      lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * clamp(y / size, 0, 1)))) * 180) / Math.PI,
    };
  }
  function source(country, demo, maps) {
    if (demo) return { demo: true };
    const code = String(country || 'FR').toUpperCase();
    if (code === 'FR') return { code, credit: 'Plan IGN · © IGN' };
    if (maps?.foreignTiles !== true || !/^[A-Z]{2}$/.test(code))
      return { warning: 'Aucun fond routier configuré hors de France.' };
    return { code, credit: maps.foreignAttribution || 'Fond cartographique configuré par l’entreprise' };
  }
  function attribution(provider) {
    if (provider.demo) return '';
    return `<span class="ct-credit${provider.warning ? ' ct-warning' : ''}">${esc(provider.warning || provider.credit)}</span>`;
  }
  function tiles({ center, zoom, factor = 1, width, height }, provider, svg) {
    if (!provider.code) return '';
    const count = 2 ** zoom,
      side = 256 * factor;
    const left = center.x * factor - width / 2,
      top = center.y * factor - height / 2;
    const right = Math.ceil((left + width) / side),
      bottom = Math.min(count, Math.ceil((top + height) / side));
    let result = '';
    for (let i = Math.floor(left / side); i < right; i++) {
      for (let j = Math.max(0, Math.floor(top / side)); j < bottom; j++) {
        const src = `/api/tiles/${provider.code}/${zoom}/${wrap(i, count)}/${j}.png`;
        const x = i * side - left,
          y = j * side - top;
        result += svg
          ? `<image class="ct-tile" href="${src}" x="${x}" y="${y}" width="${side}" height="${side}" preserveAspectRatio="none"/>`
          : `<img class="ct-tile" alt="" draggable="false" referrerpolicy="no-referrer" src="${src}" width="256" height="256" style="left:${x}px;top:${y}px">`;
      }
    }
    return result;
  }

  // Mini-carte de fiche : même origine et même zoom que le repère déplaçable.
  function tuiles({ lat, lng, zoom, width, height, country, demo, maps }) {
    if (
      !valid({ lat, lng }) ||
      !Number.isInteger(zoom) ||
      zoom < 0 ||
      zoom > 18 ||
      ![width, height].every((n) => Number.isFinite(n) && n > 0 && n <= 4096)
    )
      return '';
    const provider = source(country, demo, maps);
    const center = project({ lat, lng }, zoom);
    return `<div class="ct-tiles">${tiles({ center, zoom, width, height }, provider, false)}${attribution(provider)}</div>`;
  }

  // Le cadre inclut tous les sommets des trajets, y compris les détours entre
  // deux sites proches. Le zoom de tuile reste entier, l'échelle SVG est continue.
  function roadFrame(points, width, height) {
    const origin = project(points[0], 0).x;
    const unwrap = (x) => origin + wrap(x - origin + 128, 256) - 128;
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const point of points) {
      const { x, y } = project(point, 0);
      left = Math.min(left, unwrap(x));
      right = Math.max(right, unwrap(x));
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    const pixels = Math.min((width - 144) / (right - left), (height - 138) / (bottom - top), 2 ** 18);
    const zoom = clamp(Math.round(Math.log2(pixels)), 0, 18);
    const factor = pixels / 2 ** zoom;
    const center = { x: ((left + right) / 2) * 2 ** zoom, y: ((top + bottom) / 2) * 2 ** zoom };
    const latitude = (unproject(center, zoom).lat * Math.PI) / 180;
    const scale = (pixels * 256) / (2 * Math.PI * 6378.137 * Math.cos(latitude));
    return {
      center,
      zoom,
      factor,
      width,
      height,
      scale,
      project(point) {
        const { x, y } = project(point, 0);
        return {
          x: width / 2 + (unwrap(x) - (left + right) / 2) * pixels,
          y: height / 2 + (y - (top + bottom) / 2) * pixels,
        };
      },
    };
  }

  // La démonstration conserve sa projection locale sans requêtes de tuiles.
  function localFrame(points, width, height) {
    const origin = points[0].lng;
    const longitude = (lng) => ((lng - origin + 540) % 360) - 180;
    let south = 90,
      north = -90,
      left = 180,
      right = -180;
    for (const { lat, lng } of points) {
      south = Math.min(south, lat);
      north = Math.max(north, lat);
      left = Math.min(left, longitude(lng));
      right = Math.max(right, longitude(lng));
    }
    const latCenter = (south + north) / 2;
    const lngCenter = (left + right) / 2;
    const perDegree = (6371 * Math.PI) / 180;
    const perLongitude = perDegree * Math.max(0.001, Math.cos((latCenter * Math.PI) / 180));
    const scale = Math.min(
      (width - 144) / Math.max(3, (right - left) * perLongitude),
      (height - 138) / Math.max(3, (north - south) * perDegree),
    );
    const project = (p) => ({
      x: width / 2 + (longitude(p.lng) - lngCenter) * scale * perLongitude,
      y: height / 2 + (latCenter - p.lat) * scale * perDegree,
    });
    return { project, scale, width, height };
  }

  function demoImage({ project, width, height }) {
    // Recadrage du fond local IGN selon CARTE.md, uniquement en zone couverte.
    const nw = project({ lng: 5.7735, lat: 45.67175 });
    const se = project({ lng: 6.0465, lat: 45.53525 });
    const local = nw.x <= 0 && nw.y <= 0 && se.x >= width && se.y >= height && se.x <= width * 5;
    return local
      ? `<image class="ct-relief" href="/savoie.svg#tournee" x="${round(nw.x)}" y="${round(nw.y)}" width="${round(se.x - nw.x)}" height="${round(se.y - nw.y)}" preserveAspectRatio="none"/>`
      : '';
  }
  function backdrop(bounds, provider) {
    const { scale, width, height } = bounds;
    const image = provider.demo ? demoImage(bounds) : tiles(bounds, provider, true);
    // Une maille correspond à la longueur indiquée par la barre d'échelle.
    const ideal = 88 / scale;
    const unit = 10 ** Math.floor(Math.log10(ideal));
    const km = unit * (ideal >= 5 * unit ? 5 : ideal >= 2 * unit ? 2 : 1);
    const interval = round(km * scale);
    const label = km < 1 ? `${Math.round(km * 1000)} m` : `${Math.round(km)} km`;
    let grid = '';
    for (let x = (width / 2) % interval; x < width; x += interval) grid += `M${round(x)} 0V${height}`;
    for (let y = (height / 2) % interval; y < height; y += interval) grid += `M0 ${round(y)}H${width}`;
    return `<path class="ct-grid" d="${grid}"/>${image}
      <g class="ct-compass" transform="translate(${width - 27} 25)">
        <text y="0">N</text><path d="M0 5 8 26 0 21 -8 26Z"/><path fill="#5593ad" d="M0 5 8 26 0 21Z"/>
      </g>
      <g class="ct-scale" transform="translate(18 ${height - 17})">
        <text x="${interval / 2}" y="-10">${label}</text>
        <path d="M0 -5V0H${interval}V-5M${interval / 2} 0v-3"/>
      </g>`;
  }

  // Les marqueurs décalés ne changent jamais les coordonnées du trajet.
  // Une tige relie chaque numéro à la position partagée ou très proche.
  function markers(points, { project, width, height }, reserved) {
    const groups = [];
    for (const site of points) {
      const p = project(site);
      const group = groups.find((g) => Math.hypot(g.x - p.x, g.y - p.y) < 5);
      if (group) group.items.push(site);
      else groups.push({ ...p, items: [site] });
    }
    let leaders = '',
      buttons = '';
    function free(x, y) {
      return (
        x > 18 &&
        y > 18 &&
        x < width - 18 &&
        y < height - 18 &&
        reserved.every((box) => Math.abs(box.x - x) > box.w + 17 || Math.abs(box.y - y) > box.h + 17)
      );
    }
    for (const group of groups) {
      const count = group.items.length;
      for (const [index, site] of group.items.entries()) {
        const p = project(site);
        const angle = (2 * Math.PI * index) / count - (count === 2 ? Math.PI : Math.PI / 2);
        const radius = count === 1 ? 0 : Math.max(24, Math.ceil(25 / Math.sin(Math.PI / count)));
        let x = p.x + radius * Math.cos(angle),
          y = p.y + radius * Math.sin(angle);
        if (!free(x, y)) {
          // Recherche du premier emplacement libre en s'écartant du point réel.
          outer: for (let r = 25; r < Math.hypot(width, height); r += 16) {
            for (let a = angle; a < angle + 2 * Math.PI; a += 16 / r) {
              const u = p.x + r * Math.cos(a),
                v = p.y + r * Math.sin(a);
              if (free(u, v)) {
                x = u;
                y = v;
                break outer;
              }
            }
          }
        }
        reserved.push({ x, y, w: 17, h: 17 });
        if (Math.hypot(x - p.x, y - p.y) > 1)
          leaders += `<path d="M${xy(p)}L${xy({ x, y })}"/><circle cx="${round(p.x)}" cy="${round(p.y)}" r="3"/>`;
        const shape = site.depot
          ? '<rect x="-15" y="-15" width="30" height="30" rx="8"/><path d="M-8 -2 0 -8 8 -2V7H4V0H-4V7H-8Z"/>'
          : `<circle r="15"/><text y="5">${site.number}</text>`;
        buttons += `<g transform="translate(${xy({ x, y })})" class="ct-stop${site.depot ? ' ct-depot' : site.proposed ? ' ct-new' : ''}"><title>${esc(site.caption)}</title>${shape}</g>`;
      }
    }
    return `<g class="ct-links">${leaders}</g>${buttons}`;
  }

  function places(sites, towns, { project, width, height }, reserved) {
    let result = '';
    const shown = new Set();
    function place(site, nearby) {
      const city = String(site.city || '').trim();
      if (!city || shown.has(key(city))) return;
      const p = project(site);
      if (p.x < 6 || p.y < 6 || p.x > width - 6 || p.y > height - 6) return;
      const name = city.length > 28 ? city.slice(0, 27) + '…' : city;
      const w =
        Math.ceil(
          ([...name].reduce((n, c) => n + (/[ijlI '.]/.test(c) ? 0.36 : /[mwMW]/.test(c) ? 1 : 0.69), 0) *
            (nearby ? 12 : 14)) /
            2,
        ) + 5;
      const h = 10;
      const available = (x, y) =>
        x > w + 4 &&
        x < width - w - 4 &&
        y > h + 3 &&
        y < height - h - 3 &&
        reserved.every((box) => Math.abs(box.x - x) > w + box.w || Math.abs(box.y - y) > h + box.h);
      const gaps = nearby ? [14] : [32, 50, 68, 86, 104];
      for (const gap of gaps) {
        for (const [dx, dy] of [
          [0, -gap],
          [0, gap],
          [w + gap - 6, 0],
          [-w - gap + 6, 0],
        ]) {
          const x = Math.min(width - w - 5, Math.max(w + 5, p.x + dx)),
            y = p.y + dy;
          if (!available(x, y)) continue;
          if (nearby) {
            if (
              !reserved.every((box) => Math.abs(box.x - p.x) > box.w + 4 || Math.abs(box.y - p.y) > box.h + 4)
            )
              return;
            reserved.push({ ...p, w: 4, h: 4 });
            result += `<circle class="ct-town-dot" cx="${round(p.x)}" cy="${round(p.y)}" r="2.7"/>`;
          }
          reserved.push({ x, y, w, h });
          shown.add(key(city));
          result += `<text class="${nearby ? 'ct-town' : 'ct-city'}" x="${round(x)}" y="${round(y + 4)}">${esc(name)}</text>`;
          return;
        }
      }
    }
    for (const site of sites) place(site, false);
    for (const town of towns) if (valid(town)) place(town, true);
    return result;
  }

  function view(sites, routes, towns, points, compact, provider) {
    const frame = provider.demo ? localFrame : roadFrame;
    const bounds = frame(points, compact ? 348 : 720, compact ? 306 : 330);
    const { width, height, project } = bounds;
    const reserved = [
      { x: width - 26, y: 31, w: 17, h: 27 },
      { x: 60, y: height - 27, w: 57, h: 18 },
    ];
    const pins = markers(sites, bounds, reserved);
    const roads = routes
      .map(({ line, proposed, estimated }) => {
        const path = line.map((p) => xy(project(p))).join(' ');
        return `<polyline class="ct-leg${proposed ? ' ct-new' : ''}${estimated ? ' ct-estimate' : ''}" points="${path}"/>`;
      })
      .join('');
    return `<svg class="${compact ? 'ct-compact' : 'ct-wide'}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
      ${backdrop(bounds, provider)}${roads}${places(sites, provider.code ? [] : towns, bounds, reserved)}${pins}
    </svg>`;
  }

  function render({ stops = [], base, legs = [], towns = [], demo = false, maps }) {
    const sites = [];
    const lookup = new Map();
    for (const [i, s] of stops.entries()) {
      if (!valid(s)) continue;
      const caption = [
        `${i + 1}. ${s.name || s.city || 'Visite'}`,
        s.name && s.city,
        s.proposed && 'Proposition',
      ]
        .filter(Boolean)
        .join(' · ');
      const site = { ...s, number: i + 1, caption, depot: false };
      sites.push(site);
      lookup.set(s.id, site);
    }
    if (!sites.length)
      return '<p class="ct-empty">Aucune position disponible pour représenter cette tournée.</p>';
    const missing = stops.length - sites.length;
    if (valid(base)) {
      const depot = { ...base, depot: true, caption: base.name || 'Départ et retour' };
      sites.unshift(depot);
      lookup.set('base', depot);
    }
    // Une tournée transfrontalière requiert aussi le fond hors France.
    const foreign = sites.find((s) => s.country && String(s.country).toUpperCase() !== 'FR');
    const provider = source(foreign?.country, demo, maps);
    const routes = [];
    const points = [...sites];
    for (const { from, to, path, km, estimated: fallback } of legs) {
      if (km === null) continue;
      const a = lookup.get(from),
        b = lookup.get(to);
      if (!a || !b) continue;
      const shape = Array.isArray(path) ? path.map((pair) => ({ lng: pair?.[0], lat: pair?.[1] })) : [];
      const hasPath = shape.length >= 2 && shape.every(valid);
      const estimated = !!fallback || !hasPath;
      const line = hasPath ? shape : [a, b];
      for (const p of line) points.push(p);
      routes.push({ line, estimated, proposed: a.proposed || b.proposed });
    }
    const title = sites.map((site) => site.caption).join(' · ');
    const notice = missing
      ? `<figcaption>${missing === 1 ? 'Un arrêt sans position n’est pas représenté.' : `${missing} arrêts sans position ne sont pas représentés.`}</figcaption>`
      : '';
    return `<figure class="ct-frame"><div class="ct-map" role="img" aria-label="${esc('Tournée · ' + title)}">
      ${view(sites, routes, towns, points, false, provider)}${view(sites, routes, towns, points, true, provider)}
    </div>${attribution(provider)}${notice}</figure>`;
  }

  // Une panne de fond de carte ne masque ni le tracé ni les repères.
  if (typeof document !== 'undefined')
    document.addEventListener(
      'error',
      ({ target }) => {
        if (!target.classList?.contains('ct-tile')) return;
        const label = target.closest('.ct-frame,.ct-tiles')?.querySelector('.ct-credit');
        if (label && !label.classList.contains('ct-warning')) {
          label.classList.add('ct-warning');
          label.append(' · Fond routier incomplet ou indisponible.');
        }
        target.remove();
      },
      true,
    );

  return { render, project, unproject, tuiles };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CarteTournee;
