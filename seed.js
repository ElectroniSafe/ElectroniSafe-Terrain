// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Entreprises, personnes, sites et numéros fictifs, dans une base de démonstration isolée.
module.exports = () => {
  const day = (n) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + n);
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  };
  const company = 'Alpes Sécurité';
  const users = ['Thomas Martin', 'Lucas Bernard', 'Emma Laurent', 'Nathan Petit', 'Sofia Lopez'].map(
    (name, i) => ({
      name,
      id: 'u' + i,
      role: i ? 'tech' : 'admin',
      phone: '06 39 98 00 0' + i,
      email: name.split(' ')[0].toLowerCase() + '@example.com',
      active: true,
    }),
  );
  const clients = [
    ['Pharmacie des Alpes', 'Chambéry', '73000', '18 rue des Écoles', 'Léa Dumas'],
    ['Garage du Lac', 'La Motte-Servolex', '73290', '25 avenue des Alpes', 'Hugo Martin'],
    ['Résidence Les Cèdres', 'La Ravoire', '73490', '7 rue du Parc', 'Yanis Fabre'],
    ['Hôtel Beau Rivage', 'Le Bourget-du-Lac', '73370', '14 allée du Port', 'Anne Faure'],
    ['Boulangerie Morel', 'Saint-Alban-Leysse', '73230', '3 place des Tilleuls', 'Pierre Morel'],
    ['Cabinet Altitude', 'Chambéry', '73000', '4 rue des Fleurs', 'Paul Leblanc'],
    ['Villa Montclair', 'Bassens', '73000', '12 rue du Château', 'Jade Dubois'],
    ['Atelier Mont Blanc', 'Aix-les-Bains', '73100', '8 passage des Thermes', 'Camille Roy'],
    ['Optique Bellevue', 'Chambéry', '73000', '2 rue du Centre', 'Jean Robert'],
    ['Résidence Le Belvédère', 'Cognin', '73160', '9 avenue de Savoie', 'Inès Blanchard'],
    ['Brasserie du Parc', 'La Ravoire', '73490', '16 rue du Stade', 'Chloé Renard'],
    ['Les Jardins de Savoie', 'Chambéry', '73000', '2 rue des Jardins', 'Louis Garin'],
  ].map(([name, city, zip, address, contact], i) => ({
    id: 'c' + i,
    name,
    city,
    zip,
    address,
    contact,
    email: `contact${i}@example.com`,
    phone: '06 39 98 01 ' + String(i).padStart(2, '0'),
    notes: '',
  }));
  const equipment = clients.flatMap(({ id: clientId }, i) =>
    [
      ['Alarme', 'Centrale intrusion', 'Ajax', 'Hub 2 Plus', 'Local technique'],
      ['Alarme', 'Détecteur de mouvement', 'Ajax', 'MotionProtect', 'Entrée'],
      ['Vidéo', 'Caméra dôme', 'Hikvision', 'DS-2CD2143G2-I', 'Accueil'],
      ['Vidéo', 'Enregistreur réseau', 'Dahua', 'NVR4108', 'Bureau'],
      ['Alarme', 'Sirène extérieure', 'Ajax', 'StreetSiren', 'Façade'],
    ]
      .slice(0, 3 + (i % 3))
      .map(([kind, name, brand, model, location], n) => ({
        id: `e${i}-${n}`,
        clientId,
        kind,
        name,
        brand,
        model,
        location,
        serial: `DEMO-${10160 + 10 * i + n}`,
        installed: day(-1100 - i * 4),
        battery:
          kind === 'Alarme' ? day(-[188, 325, 193, 201, 356, 384, 755, 211, 780, 211, 157, 301][i] - n) : '',
      })),
  );
  // Configurations fictives pour la démonstration. Les seuils restent réglables par entreprise.
  const powers = [
    [{ kind: 'batterie', ref: 'BAT-37-DEMO', qty: 1, months: 36 }],
    [{ kind: 'pile', ref: 'CR123A', qty: 1, months: 24 }],
    [],
    [],
    [{ kind: 'pile', ref: 'CR123A', qty: 4, months: 24 }],
    [{ kind: 'pile', ref: 'CR2032', qty: 1, months: 18 }],
    [{ kind: 'pile', ref: 'AA LR6', qty: 2, months: 12 }],
  ];
  const catalog = [
    ...equipment.filter((e) => e.clientId === 'c2'),
    { kind: 'Alarme', name: 'Contact d’ouverture', brand: 'Alpes', model: 'CO-20' },
    { kind: 'Alarme', name: 'Détecteur de fumée', brand: 'Alpes', model: 'DF-10' },
  ].map(({ kind, name, brand, model }, i) => ({
    id: 'm' + i,
    kind,
    name,
    brand,
    model,
    power: powers[i],
    photo: '',
  }));
  for (const item of equipment) {
    const model = catalog.find((c) => c.model === item.model);
    item.power = model.power;
    item.catalogId = model.id;
    item.accumulator = '';
    if (model.id === 'm0') {
      item.accumulator = item.battery;
      item.battery = '';
    }
  }
  const contracts = clients
    .filter((_, i) => ![2, 6].includes(i))
    .map(({ id: clientId }, i) => {
      const left = [128, 270, 120, 350, 7, 15, 62, 185, 20, -28][i];
      return {
        id: 'k' + i,
        clientId,
        number: `CT-${day(left - 365).slice(0, 4)}-${120 + i}`,
        start: day(left - 365),
        end: day(left),
        paid: i !== 7,
        visits: 2,
        amount: 320 + i * 60,
        notes: 'Deux visites préventives par an.',
      };
    });
  const jobs = [];
  function add(i, u, d, time, duration, type, status, notes, next = '') {
    const user = users[u],
      client = clients[i],
      list = equipment.filter((e) => e.clientId === client.id);
    const k = contracts.find((k) => k.clientId === client.id && k.start <= day(d) && k.end >= day(d));
    const job = {
      id: 'j' + String(jobs.length + 1).padStart(3, '0'),
      clientId: client.id,
      userId: user.id,
      contractId: k?.id || '',
      date: day(d),
      time,
      duration,
      type,
      status,
      notes,
      summary: '',
      lines: [],
      next,
    };
    if (status === 'active')
      job.timer = {
        elapsedMs: 1314000,
        runningSince: null,
        state: 'paused',
        billedMinutes: 0,
        amountCents: 0,
      };
    if (status === 'done') {
      job.snapshot = {
        company,
        user: { id: user.id, name: user.name },
        client: {
          id: client.id,
          name: client.name,
          address: client.address,
          zip: client.zip,
          city: client.city,
        },
        equipment: list.slice(0, 3),
        contractNumber: k?.number || '',
      };
      job.lines = list.slice(0, 3).map((e, n) => ({
        equipmentId: e.id,
        action: [
          'Contrôle de la transmission et test de l’alimentation.',
          'Test de détection et vérification de la portée.',
          'Nettoyage de l’objectif et contrôle du flux vidéo.',
        ][n],
        battery: false,
        photos: [],
      }));
      job.summary = 'Les essais sont concluants. Le système est opérationnel à notre départ.';
    }
    jobs.push(job);
  }
  add(0, 1, 0, '08:30', 60, 'Maintenance', 'done', 'Contrôle annuel du système d’alarme.', day(182));
  add(
    1,
    2,
    0,
    '10:00',
    90,
    'Installation',
    'active',
    'Installer deux caméras en façade et vérifier la couverture du parking.',
  );
  add(
    2,
    3,
    0,
    '11:30',
    60,
    'Dépannage',
    'planned',
    'Diagnostic des déclenchements intempestifs dans le hall.',
  );
  add(
    3,
    1,
    0,
    '14:00',
    120,
    'Maintenance',
    'planned',
    'Tester les détecteurs et remplacer les piles si nécessaire.',
  );
  add(4, 4, 0, '16:30', 60, 'Maintenance', 'planned', 'Vérifier l’enregistreur et les caméras.');
  for (let d = 1; d <= 7; d++) {
    for (let n = 0; n < [0, 3, 1, 4, 2, 3, 2, 1][d]; n++)
      add(
        (d * 5 + n) % 12,
        ((n + d) % 4) + 1,
        d,
        ['08:30', '10:00', '13:30', '15:00'][n],
        60,
        ['Maintenance', 'Installation', 'Maintenance', 'Dépannage'][n],
        'planned',
        'Vérifier les équipements et effectuer les essais avec le client.',
      );
  }
  for (let d = 1; d <= 7; d++)
    for (let n = 0; n < [0, 4, 3, 5, 2, 3, 1, 2][d]; n++)
      add(
        (d + n + 3) % 12,
        ((d + n) % 4) + 1,
        -d,
        ['08:00', '09:30', '11:00', '14:00', '16:00'][n],
        60,
        'Maintenance',
        'done',
        'Visite de contrôle.',
      );
  add(6, 3, -181, '14:00', 90, 'Maintenance', 'done', 'Contrôle semestriel.', day(3));
  const customers = [
    {
      id: 'groupe1',
      name: 'Régie des Bauges',
      contact: 'Jade Petit',
      phone: '06 39 98 00 92',
      email: 'regie@example.org',
      address: '',
      zip: '',
      city: 'Chambéry',
    },
  ];
  for (const i of [2, 9]) clients[i].customerId = 'groupe1';
  const done = jobs.filter((j) => j.status === 'done').sort((a, b) => a.date.localeCompare(b.date));
  const history = new Set();
  for (const [i, j] of done.entries()) {
    if (i % 3 === 0 && i !== 0) continue;
    const pick = i % 4 === 0 ? 0 : 1;
    const device = equipment.find((e) => e.id === j.lines[pick].equipmentId);
    if (history.has(device.id)) continue;
    history.add(device.id);
    const line = j.lines[pick],
      plan = device.power[0],
      column = pick ? 'battery' : 'accumulator';
    const before = day(-(i === 1 || i === 4 ? 265 : 1200));
    line.previousDates = { [plan.kind]: before };
    line.changes = [{ kind: plan.kind, qty: plan.qty, ref: plan.ref }];
    line.battery = !!pick;
    device[column] = j.date;
    j.snapshot.equipment = structuredClone(j.snapshot.equipment);
  }
  // Installation clôturée sans procès-verbal, pour essayer la réception signée.
  add(5, 2, -12, '09:00', 120, 'Installation', 'done', 'Pose du système d’alarme et des caméras.');
  return { company, users, customers, clients, catalog, equipment, contracts, jobs };
};
