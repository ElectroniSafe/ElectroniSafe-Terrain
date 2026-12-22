// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { store, resources } = require('./lib/store');
const { sessions, hashPassword, verify } = require('./lib/auth');
const { headers, checkOrigin, serveAsset, json, readJson } = require('./lib/http');
const { readPhoto } = require('./lib/photos');
const { sourceArchive, license } = require('./lib/source');
const { state, mutate, reportFields, siteAddress } = require('./lib/business');
const positions = require('./lib/positions');
const rights = require('./lib/droits');
const valid = require('./lib/validation');
const { ensure } = valid;

function demoData() {
  const data = require('./seed')();
  for (const job of data.jobs) {
    if (job.snapshot) job.snapshot = reportFields(job.snapshot, job.lines);
  }
  return data;
}

function createServer({
  filename,
  demo = false,
  extensions = false,
  suite = false,
  simplicite = false,
  publicOrigin = null,
  mailTransport = null,
  automation = null,
  hostingEnv = process.env,
  mapEnv = process.env,
  mapFetch = demo ||
  process.env.NODE_TEST_CONTEXT ||
  process.env.NODE_ENV === 'test' ||
  filename === ':memory:'
    ? null
    : fetch,
}) {
  if (
    publicOrigin &&
    (demo || publicOrigin.protocol !== 'https:' || publicOrigin.href !== publicOrigin.origin + '/')
  ) {
    throw new Error('PUBLIC_ORIGIN doit être une origine HTTPS sans chemin, hors démonstration.');
  }
  const formules = require('./lib/formules');
  const hosting = demo ? null : require('./lib/hebergement').config(hostingEnv);
  const billing = hosting?.plan
    ? require('./lib/abonnement').create(hostingEnv, {
        activeUsers: () => formules.activeUsers(database),
      })
    : null;
  const suspended = !!hosting?.suspended;
  const withExtensions = extensions === true || require('./lib/hebergement').extensions(hostingEnv);
  const withSuite = suite === true || require('./lib/hebergement').extensions(hostingEnv, 'TERRAIN_SUITE');
  const withSimplicite =
    simplicite === true || require('./lib/hebergement').extensions(hostingEnv, 'TERRAIN_SIMPLICITE');
  const database = store(filename, demo ? demoData : null);
  if (publicOrigin && !database.setting('company')) {
    database.db.close();
    throw new Error('Configurez d’abord le responsable sur 127.0.0.1, sans HOST ni PUBLIC_ORIGIN.');
  }
  if (withExtensions) {
    database.extensions = true;
    if (withSuite) database.suite = true;
    if (withSuite && withSimplicite) database.simplicite = true;
    require('./lib/dossiers').init(database);
  }
  const auth = sessions(database.db, demo, !!publicOrigin, !!automation || !!hosting);
  const security = require('./lib/securite').security({ database, auth, demo, signedIn });
  const services = () =>
    require('./lib/europe').configure(mapEnv, database.licence?.has('cartographie_europe'));
  const cache = require('./lib/cache-trajets').cache(database.db);
  const cartography = { database, signedIn, security, fetcher: mapFetch, services, cache };
  const tiles = require('./lib/tuiles').service(cartography);
  database.stockCosts = require('./lib/stocks').costs;
  const routing = require('./lib/routes').service({
    ...cartography,
    availability: require('./lib/stocks').availability,
  });
  const fabricants = require('./lib/fabricants').service({ database, signedIn, security, demo });
  const mail = demo ? null : mailTransport || require('./lib/rapports').mailConfig(process.env);
  const bibliothequeApi = require('./lib/bibliotheque').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const facturationApi = require('./lib/facturation').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const smsApi = require('./lib/sms').service({
    database,
    signedIn,
    security,
    demo,
    suspended,
    publicOrigin,
    schedule: true,
  });
  const marqueApi = require('./lib/marque').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const importationApi = require('./lib/importation').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const plansApi = require('./lib/plans').service({ database, signedIn, security, demo, mail, publicOrigin });
  const abonnementsApi = require('./lib/abonnements').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const equipeApi = require('./lib/equipe').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const portail = database.suite
    ? require('./lib/portail').service({ database, auth, security, signedIn })
    : null;
  const espaceApi = require('./lib/espace').service({
    portail,
    sms: smsApi,
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const controlesApi = require('./lib/controles').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const stocksApi = require('./lib/stocks').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const gestionApi = require('./lib/gestion').service({
    database,
    signedIn,
    security,
    demo,
    mail,
    publicOrigin,
  });
  const liaison = database.extensions
    ? require('./lib/liaison').service({ database, signedIn, security, demo, suspended, env: hostingEnv })
    : null;
  const modules = database.extensions
    ? {
        ...(database.suite
          ? {
              portail: portail.route,
              ...(database.simplicite
                ? {
                    simplicite: require('./lib/simplicite').service({
                      database,
                      signedIn,
                      security,
                      suspended,
                    }),
                    proximite: require('./lib/proximite').service({
                      database,
                      signedIn,
                      security,
                      suspended,
                    }),
                    bureau: require('./lib/bureau').service({ database, signedIn, security, suspended }),
                  }
                : {}),
              gouvernance: require('./lib/gouvernance').service({ database, signedIn, security, suspended }),
              chantiers: require('./lib/chantiers').service({ database, signedIn, security, suspended }),
              engagements: require('./lib/engagements').service({ database, signedIn, security, suspended }),
              patrimoine: require('./lib/patrimoine').service({ database, signedIn, security, suspended }),
            }
          : {}),
        liaison: liaison.route,
        parc: require('./lib/parc').service({
          database,
          signedIn,
          security,
          demo,
          suspended,
          mail,
          publicOrigin,
        }),
        commerce: require('./lib/commerce').service({
          database,
          signedIn,
          security,
          demo,
          suspended,
          mail,
          publicOrigin,
        }),
        logistique: require('./lib/logistique').service({
          database,
          signedIn,
          security,
          demo,
          suspended,
          mail,
          publicOrigin,
        }),
        pilotage: require('./lib/pilotage').service({
          database,
          signedIn,
          security,
          demo,
          suspended,
          mail,
          publicOrigin,
        }),
      }
    : null;
  const enterpriseExport = require('./lib/export').service({ database, filename, demo, signedIn, security });
  const recovery = require('./lib/recuperation').service({ database, security, mail, publicOrigin });
  const reports = require('./lib/rapports').service({
    database,
    demo,
    signedIn,
    security,
    mailTransport: mail,
  });
  const retention = require('./lib/conservation').conservation({
    database,
    security,
    signedIn,
    reports,
    schedule: !suspended,
  });
  let sender;
  const licence = require('./lib/licence').service({
    database,
    security,
    signedIn,
  });
  database.licence = licence;
  database.allowAutomatic = () => !demo && !suspended && reports.enabled;
  if (!demo && !suspended && automation) automation.attach({ database, deliver: reports.deliver });
  if (!demo && !suspended && !automation)
    sender = require('./lib/envoi-auto').service({ database, reports, security });
  let archive;

  function current(req) {
    const id = auth.current(req);
    const user = id && database.get('users', id);
    return require('./lib/equipe').allowed(database, user) ? user : null;
  }

  function signedIn(req) {
    const user = current(req);
    ensure(user, 401, 'Connectez-vous pour continuer.');
    return user;
  }

  async function getState(req, res) {
    let me = current(req);
    if (!me && demo) {
      me = database.list('users').find((u) => u.role === 'admin');
      auth.replace(req, res, me.id);
    }
    // Encadré formule : grille du portail (jamais un prix écrit dans Terrain) ; sans réponse valide, « tarif indisponible ».
    const grid = me?.role === 'admin' && hosting?.plan && billing ? await billing.prices() : null;
    const view = state(database, me, demo);
    for (const site of view.clients) {
      if (site.country !== 'FR' || site.lat !== undefined) continue;
      const { lat, lng, precision } = require('./lib/geographie').position(site);
      if (precision === 'city') site.geoHint = { lat, lng };
    }
    return {
      ...view,
      ...(me && modules ? { extensions: true } : {}),
      ...(me && database.suite ? { suite: true } : {}),
      ...(me && database.simplicite ? { simplicite: require('./lib/simplicite').view(database, me) } : {}),
      ...(me?.role === 'tech' && database.suite
        ? { procedureStamp: require('./lib/patrimoine').stamp(database, me) }
        : {}),
      maps: me ? services().public : undefined,
      routing:
        me?.role === 'admin'
          ? {
              ...require('./lib/routes').settings(database),
              personal: require('./lib/departs').configured(database),
            }
          : undefined,
      permissions: me?.role === 'admin' ? rights.config(database) : undefined,
      retention: me?.role === 'admin' ? retention.plan() : undefined,
      rightsAlerts:
        me?.role === 'admin' && database.suite ? require('./lib/gouvernance').alerts(database) : undefined,
      licence: me?.role === 'admin' ? licence.info() : undefined,
      recovery: !!mail,
      hosted: !!automation || !!hosting,
      hosting: hosting && { dpa: hosting.dpa, legal: hosting.legal, suspended: hosting.suspended },
      plan:
        me?.role === 'admin' && hosting?.plan
          ? formules.summary(hosting.plan, formules.activeUsers(database), grid)
          : undefined,
      billing: me?.role === 'admin' && !!billing,
      suspended,
      automaticReports:
        !!me && rights.has(database, me, 'envoyer_rapport_client') && database.allowAutomatic(),
      smtp: !suspended && me && rights.has(database, me, 'envoyer_rapport_client') ? reports.enabled : false,
      encrypted: !!require('./lib/coffre').storage(database.db).photoKey,
      sourceUrl: '/source.tar.gz',
      version: require('./package.json').version,
    };
  }

  async function setup(req, res, body) {
    const available = () => ensure(!database.setting('company'), 409, 'Configuration déjà effectuée.');
    available();
    const company = valid.text(body.company, 'Entreprise', 180, true);
    const user = valid.user({ ...body, active: true }, 'admin');
    auth.beginAttempt(req, user.email);
    const hash = await hashPassword(body.password);
    database.atomic(() => {
      available();
      const id = database.insert('users', user);
      database.assignPassword(id, hash);
      database.set('company', company);
      security.log({ id }, 'setup', 'users', id);
      auth.replace(req, res, id);
    });
    auth.success(user.email);
  }

  async function login(req, res, body) {
    const email = valid.email(body.email);
    auth.beginAttempt(req, email);
    const account = database.credentials(email);
    await verify(body.password, account?.hash);
    database.atomic(() => {
      const now = database.credentials(email);
      ensure(
        now?.id === account.id &&
          now.hash === account.hash &&
          require('./lib/equipe').allowed(database, database.get('users', account.id)),
        401,
        'Identifiants incorrects.',
      );
      security.login(account.id, body.code);
      auth.replace(req, res, account.id);
    });
    auth.success(email);
  }

  async function changePassword(req, res, body) {
    ensure(!demo, 404, 'Indisponible en démonstration.');
    const user = signedIn(req);
    auth.beginAttempt(req, user.email);
    const account = database.credentials(user.email);
    await verify(body.currentPassword, account?.hash, 'Mot de passe actuel incorrect.');
    ensure(body.currentPassword !== body.password, 400, 'Choisissez un nouveau mot de passe différent.');
    const hash = await hashPassword(body.password);
    database.atomic(() => {
      // Une déconnexion, désactivation ou réinitialisation peut avoir eu lieu
      // pendant la dérivation asynchrone. Contrôler à nouveau avant l'écriture.
      const active = signedIn(req);
      ensure(
        active.id === user.id &&
          active.email === user.email &&
          database.credentials(active.email)?.hash === account.hash,
        409,
        'Compte modifié. Reconnectez-vous.',
      );
      database.update('users', active.id, active);
      database.assignPassword(active.id, hash);
      security.log(active, 'password', 'users', active.id);
      auth.replace(req, res, active.id);
    });
    auth.success(user.email);
  }

  async function sessionRoute(req, res, pathname) {
    const body = await readJson(req);
    if (pathname === '/api/setup') await setup(req, res, body);
    if (pathname === '/api/login') await login(req, res, body);
    if (pathname === '/api/password') await changePassword(req, res, body);
    if (pathname === '/api/logout') {
      const u = current(req);
      if (u) security.log(u, 'logout', 'users', u.id);
      auth.replace(req, res, null);
    }
    if (pathname === '/api/demo') {
      ensure(demo, 404, 'Route introuvable.');
      const id = valid.identifier(body.id);
      ensure(
        require('./lib/equipe').allowed(database, database.get('users', id)),
        404,
        'Compte de démonstration introuvable.',
      );
      auth.replace(req, res, id);
    }
    json(res, { ok: true });
  }

  async function resourceRoute(req, res, table, id) {
    const method = req.method;
    ensure(resources.includes(table), 404, 'Route introuvable.');
    ensure(id ? ['PUT', 'DELETE'].includes(method) : method === 'POST', 405, 'Méthode non autorisée.');
    const before = signedIn(req);
    const body = await readJson(
      req,
      table === 'jobs' ? 15 * 1024 * 1024 : table === 'catalog' ? 350 * 1024 : undefined,
    );
    let hash, position;
    if (table === 'clients' && method !== 'DELETE') {
      const actor = signedIn(req);
      ensure(actor.id === before.id, 403, 'Le compte actif a changé.');
      const address = siteAddress(database, actor, method, id, body);
      if (address) position = await positions.locate(address, mapFetch, services().search);
    }
    if (table === 'users') {
      ensure(before.role === 'admin', 403, 'Accès refusé.');
      ensure(id !== before.id || !body.password, 403, 'Utilisez le changement de mot de passe du profil.');
      // Nouveau technicien : le responsable confirme l’avoir informé (note d’information,
      // contrat ou note de service, CSE). Contrôle serveur ; les comptes existants ne sont pas concernés.
      ensure(
        method !== 'POST' || body.informed === true,
        400,
        'Cochez « J’ai informé ce technicien » avant de créer son compte.',
      );
      if (method === 'POST' || (method === 'PUT' && body.password)) hash = await hashPassword(body.password);
    }
    const result = database.atomic(() => {
      const actor = signedIn(req);
      ensure(actor.id === before.id, 403, 'Le compte actif a changé.');
      const seatsBefore = table === 'users' && hosting?.plan ? formules.activeUsers(database) : 0;
      const result = mutate(database, actor, table, method, id, body, hash, position);
      if (table === 'users' && hosting?.plan) {
        // Une place de plus que la formule : refus, la transaction est annulée.
        // Après une baisse de formule, les comptes déjà actifs restent actifs.
        const seatsAfter = formules.activeUsers(database);
        const seats = billing ? billing.seatLimit(hosting.plan.seats) : hosting.plan.seats;
        ensure(
          seatsAfter <= seats || seatsAfter <= seatsBefore,
          403,
          seats < hosting.plan.seats
            ? `Un paiement est en cours pour une formule de ${seats} place${seats > 1 ? 's' : ''} : aucun compte ne peut être activé au-delà avant sa mise en place. Terminez le paiement ou réessayez dans une heure.`
            : `Toutes les places de la formule ${hosting.plan.label} sont utilisées (${hosting.plan.seats}). Ajoutez une place ou changez de formule.`,
        );
      }
      if (table === 'users' && method === 'POST')
        security.log(actor, 'information-technicien', 'users', result.id);
      if (result.departureAction) security.log(actor, result.departureAction, 'users', result.id);
      if (result.prepared) security.log(actor, 'PUT', 'jobs', result.prepared);
      else security.log(actor, method, table, result.id);
      for (const swap of result.swaps || []) {
        security.log(actor, 'replace', 'equipment', swap.old);
        security.log(actor, 'POST', 'equipment', swap.next);
      }
      if (result.installed) security.log(actor, 'PUT', 'jobs', result.installed);
      if (table === 'clients' && method === 'POST' && !body.customerId)
        security.log(actor, 'POST', 'customers', result.customerId);
      if (table === 'jobs') {
        if (body.timerAction) security.log(actor, 'timer', 'jobs', result.id);
        if (body.status === 'done') security.log(actor, 'close', 'jobs', result.id);
        if (
          body.status === 'done' &&
          database.db.prepare('SELECT 1 FROM service_cases WHERE originId=?').get(result.id)
        )
          security.log(actor, 'sav', 'jobs', result.id);
        if (body.status === 'done' && body.signature) security.log(actor, 'signature', 'jobs', result.id);
      }
      if (result.followup) {
        security.log(actor, 'plan', 'jobs', result.followup);
        if (actor.role !== 'admin') delete result.followup;
      }
      for (const created of result.scheduled || []) security.log(actor, 'plan', 'jobs', created);
      return result;
    });
    json(res, result);
  }

  async function route(req, res) {
    headers(res, !!publicOrigin);
    const pathname = req.url.split('?', 1)[0];
    if (pathname === '/' || pathname === '/index.html')
      res.setHeader('Permissions-Policy', 'microphone=(self), geolocation=(), camera=(self)');
    if (pathname === '/api/sante') {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      const { version } = require('./package.json');
      try {
        const { bavail, blocks } = fs.statfsSync(
          filename === ':memory:' ? __dirname : path.dirname(filename),
        );
        const disk = Math.floor((100 * bavail) / blocks);
        if (!Number.isFinite(disk) || disk < 0 || disk > 100) throw Error();
        database.db.prepare('SELECT 1 FROM settings LIMIT 1').get();
        return json(res, { etat: 'ok', version, disqueLibrePct: disk });
      } catch {
        return json(res, { etat: 'erreur', version, disqueLibrePct: null }, 503);
      }
    }
    checkOrigin(req, publicOrigin);
    if (suspended) require('./lib/hebergement').guard(req.method, pathname);
    if (modules) {
      const hit = /^\/api\/([a-z]+)\//.exec(pathname);
      if (hit && Object.prototype.hasOwnProperty.call(modules, hit[1]))
        return modules[hit[1]](req, res, pathname);
    }
    if (pathname === '/api/export') return enterpriseExport(req, res);
    if (['/api/forgot', '/api/reset'].includes(pathname)) return recovery.route(req, res, pathname);
    if (pathname.startsWith('/api/tiles/')) return tiles(req, res, pathname);
    if (pathname === '/api/positions/recalculate') return positions.recalculate(cartography, req, res);
    if (pathname.startsWith('/api/routes/')) return routing(req, res, pathname);
    if (pathname.startsWith('/api/fabricants/')) return fabricants(req, res, pathname);
    if (pathname.startsWith('/api/bibliotheque/')) return bibliothequeApi(req, res, pathname);
    if (pathname.startsWith('/api/facturation/')) return facturationApi(req, res, pathname);
    if (pathname.startsWith('/api/sms/')) return smsApi.route(req, res, pathname);
    if (pathname.startsWith('/api/marque/')) return marqueApi(req, res, pathname);
    if (pathname.startsWith('/api/importation/')) return importationApi(req, res, pathname);
    if (pathname.startsWith('/api/plans/')) return plansApi(req, res, pathname);
    if (pathname.startsWith('/api/abonnements/')) return abonnementsApi(req, res, pathname);
    if (pathname.startsWith('/api/equipe/')) return equipeApi(req, res, pathname);
    if (pathname.startsWith('/api/espace/')) return espaceApi(req, res, pathname);
    if (pathname.startsWith('/api/controles/')) return controlesApi(req, res, pathname);
    if (pathname.startsWith('/api/stocks/')) return stocksApi(req, res, pathname);
    if (pathname.startsWith('/api/gestion/')) return gestionApi(req, res, pathname);
    if (pathname.startsWith('/api/droits/'))
      return rights.route(database, security, signedIn, req, res, pathname);
    if (pathname.startsWith('/api/licence/')) return licence.route(req, res, pathname);
    if (pathname === '/api/abonnement' || pathname.startsWith('/api/abonnement/')) {
      ensure(billing, 404, 'Route introuvable.');
      return billing.route(req, res, pathname, {
        admin: signedIn(req),
        readJson,
        json,
        log: (actor, ...rest) => security.log(actor, ...rest),
      });
    }
    if (pathname.startsWith('/api/retention/')) return retention.route(req, res, pathname);
    if (pathname.startsWith('/api/security/')) return security.route(req, res, pathname);
    if (pathname.startsWith('/api/reports/')) return reports.route(req, res, pathname);
    if (!pathname.startsWith('/api/')) {
      ensure(req.method === 'GET' || req.method === 'HEAD', 405, 'Méthode non autorisée.');
      if (pathname === '/LICENSE') {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        return res.end(license());
      }
      if (pathname === '/source.tar.gz') {
        archive ||= sourceArchive();
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader('Content-Disposition', 'attachment; filename="terrain-source.tar.gz"');
        return res.end(archive);
      }
      if (pathname.startsWith('/aide/')) {
        // Notices d’utilisation : réservées aux comptes connectés, sans aucune donnée d’entreprise.
        // Le guide du responsable et ses illustrations restent réservés au responsable.
        const reader = current(req);
        if (!reader) {
          res.writeHead(302, { Location: '/' });
          return res.end();
        }
        if (/^\/aide\/(?:img\/)?responsable[-.]/.test(pathname))
          ensure(reader.role === 'admin', 403, 'Notice réservée au responsable.');
      }
      return serveAsset(res, pathname, !!database.suite, !!database.simplicite);
    }
    if (req.method === 'GET' && pathname === '/api/state') return json(res, await getState(req, res));
    if (req.method === 'GET' && /^\/api\/(clients|contracts|jobs|payments|planning)(\/|$)/.test(pathname)) {
      const item = require('./lib/perimetre').read(database, signedIn(req), pathname);
      ensure(item !== undefined, 404, 'Ressource introuvable.');
      return json(res, item);
    }
    if (pathname === '/api/tournee/sync')
      return require('./lib/tournee').sync(req, res, database, signedIn, security);
    if (req.method === 'GET' && pathname === '/api/tournee') {
      const actor = signedIn(req);
      const params = new URLSearchParams(req.url.split('?')[1]);
      return json(res, require('./lib/tournee').prepare(database, actor, params.get('day')));
    }
    if (req.method === 'GET' && pathname === '/api/consommations.csv') {
      const actor = signedIn(req);
      rights.requireRight(database, actor, 'exporter_consommations');
      const usage = require('./public/consommation');
      const filters = Object.fromEntries(new URLSearchParams(req.url.split('?')[1]));
      const rows = usage.filtered(usage.history(state(database, actor, false).jobs), filters);
      security.log(actor, 'csv', 'jobs', 'consommations');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="consommations.csv"');
      return res.end(usage.csv(rows));
    }
    const sim = /^\/api\/equipment\/([\w-]{1,80})\/sim$/.exec(pathname);
    if (req.method === 'POST' && sim) {
      const before = signedIn(req);
      const body = await readJson(req);
      database.atomic(() => {
        const actor = signedIn(req);
        ensure(actor.id === before.id, 403, 'Le compte actif a changé.');
        require('./lib/materiel').changeSim(database, actor, sim[1], body);
        security.log(actor, 'sim', 'equipment', sim[1]);
        security.log(actor, 'PUT', 'jobs', body.jobId);
      });
      return json(res, { ok: true });
    }
    const thumbnail = /^\/api\/catalog\/([\w-]{1,80})\/photo$/.exec(pathname);
    if (req.method === 'GET' && thumbnail) {
      const actor = signedIn(req);
      ensure(
        ['modifier_catalogue', 'ajouter_materiel_en_visite', 'remplacer_materiel'].some((key) =>
          rights.has(database, actor, key),
        ),
        403,
        'Accès refusé.',
      );
      const jpeg = require('./lib/materiel').readImage(database.db, thumbnail[1]);
      res.setHeader('Content-Type', 'image/jpeg');
      return res.end(jpeg);
    }
    const photo = /^\/api\/photos\/([\w-]+)$/.exec(pathname);
    if (req.method === 'GET' && photo) {
      const reader = signedIn(req);
      const jpeg = readPhoto(database, reader, photo[1]);
      security.log(reader, 'photo', 'photos', photo[1]);
      res.setHeader('Content-Type', 'image/jpeg');
      return res.end(jpeg);
    }
    if (
      req.method === 'POST' &&
      ['/api/setup', '/api/login', '/api/logout', '/api/demo', '/api/password'].includes(pathname)
    ) {
      return sessionRoute(req, res, pathname);
    }
    const resource = /^\/api\/([a-z]+)(?:\/([\w-]{1,80}))?$/.exec(pathname);
    ensure(resource, 404, 'Route introuvable.');
    await resourceRoute(req, res, resource[1], resource[2]);
  }

  const server = http.createServer({ requestTimeout: 60_000, headersTimeout: 15_000 }, (req, res) => {
    route(req, res).catch((error) => {
      if (!(error instanceof valid.RequestError)) {
        console.error('Erreur serveur', error.code || error.name);
        return json(res, { error: 'Erreur interne.' }, 500);
      }
      json(res, { error: error.message }, error.status);
    });
  });
  server.once('close', () => {
    liaison?.stop();
    cache.stop();
    retention.stop();
    licence.stop();
    automation?.stop();
    const tasks = [sender?.stop(), recovery.stop(), smsApi.stop()].filter(Boolean);
    const remaining = tasks.length && Promise.allSettled(tasks);
    if (remaining)
      remaining.then(
        () => database.db.close(),
        () => database.db.close(),
      );
    else database.db.close();
  });
  return server;
}

function start() {
  const demo = process.argv.includes('--demo');
  const port = Number(process.env.PORT || (demo ? 4318 : 4317));
  const host = demo ? '127.0.0.1' : process.env.HOST || '127.0.0.1';
  const publicOrigin = !demo && process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN) : null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT invalide.');
  if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !publicOrigin) {
    throw new Error('L’écoute réseau requiert PUBLIC_ORIGIN et un proxy HTTPS.');
  }
  const directory = path.resolve(process.env.TERRAIN_DATA_DIR || path.join(__dirname, 'data'));
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filename = path.join(directory, demo ? 'demo.sqlite' : 'terrain.sqlite');
  if (!demo) require('./lib/coffre').prepareProduction(filename);
  const server = createServer({
    filename,
    demo,
    publicOrigin,
    extensions: process.argv.includes('--extensions'),
    suite: process.argv.includes('--suite'),
    simplicite: process.argv.includes('--simplicite'),
  });
  server.listen(port, host, () => {
    const url = publicOrigin?.origin || 'http://' + (host === '::1' ? '[::1]' : host) + ':' + port;
    console.log('ElectroniSafe Terrain' + (demo ? ' · Démonstration' : '') + ' · ' + url);
    if (
      process.platform === 'win32' &&
      !publicOrigin &&
      host === '127.0.0.1' &&
      process.argv.includes('--open')
    ) {
      require('node:child_process').execFile('explorer.exe', [url + '/'], { windowsHide: true }, () => {});
    }
  });
  process.once('SIGINT', () => server.close());
  process.once('SIGTERM', () => server.close());
}

if (require.main === module) start();
module.exports = { createServer };
