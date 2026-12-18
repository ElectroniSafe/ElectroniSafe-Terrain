'use strict';

// Le rendu est autonome et ne demande aucune tuile à un service distant.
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

  // Projection locale nord en haut. On ajuste le cadre aux arrêts et aux tracés
  // routiers connus, indépendamment des communes voisines proposées en repères.
  function frame(points, width, height) {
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

  function backdrop({ project, scale, width, height }) {
    // Recadrage du fond local IGN selon CARTE.md, uniquement en zone couverte.
    const nw = project({ lng: 5.7735, lat: 45.67175 });
    const se = project({ lng: 6.0465, lat: 45.53525 });
    const local = nw.x <= 0 && nw.y <= 0 && se.x >= width && se.y >= height && se.x <= width * 5;
    const image = local
      ? `<image class="ct-relief" href="/savoie.svg#tournee" x="${round(nw.x)}" y="${round(nw.y)}" width="${round(se.x - nw.x)}" height="${round(se.y - nw.y)}" preserveAspectRatio="none"/>`
      : '';

    // Une maille correspond à la longueur indiquée par la barre d'échelle.
    const ideal = 88 / scale;
    const unit = 10 ** Math.floor(Math.log10(ideal));
    const km = unit * (ideal >= 5 * unit ? 5 : ideal >= 2 * unit ? 2 : 1);
    const interval = round(km * scale);
    const label = km < 1 ? `${Math.round(km * 1000)} m` : `${Math.round(km)} km`;
    let grid = '';
    for (let x = (width / 2) % interval; x < width; x += interval) grid += `M${round(x)} 0V${height}`;
    for (let y = (height / 2) % interval; y < height; y += interval) grid += `M0 ${round(y)}H${width}`;
    return `${image}<path class="ct-grid" d="${grid}"/>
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

  function view(sites, routes, towns, points, compact) {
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
      ${backdrop(bounds)}${roads}${places(sites, towns, bounds, reserved)}${pins}
    </svg>`;
  }

  function render({ stops = [], base, legs = [], towns = [] }) {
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
    const routes = [];
    const points = [...sites];
    for (const { from, to, path } of legs) {
      const a = lookup.get(from),
        b = lookup.get(to);
      if (!a || !b) continue;
      const shape = Array.isArray(path) ? path.map((pair) => ({ lng: pair?.[0], lat: pair?.[1] })) : [];
      const estimated = shape.length < 2 || !shape.every(valid);
      const line = estimated ? [a, b] : shape;
      for (const p of line) points.push(p);
      routes.push({ line, estimated, proposed: a.proposed || b.proposed });
    }
    const title = sites.map((site) => site.caption).join(' · ');
    const notice = missing
      ? `<figcaption>${missing === 1 ? 'Un arrêt sans position n’est pas représenté.' : `${missing} arrêts sans position ne sont pas représentés.`}</figcaption>`
      : '';
    return `<figure class="ct-frame"><div class="ct-map" role="img" aria-label="${esc('Tournée · ' + title)}">
      ${view(sites, routes, towns, points, false)}${view(sites, routes, towns, points, true)}
    </div>${notice}</figure>`;
  }

  return { render };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CarteTournee;
