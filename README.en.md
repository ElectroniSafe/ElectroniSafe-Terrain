# ElectroniSafe Terrain

[Français](README.md) · **English**

<p align="center">
  <a href="https://github.com/ElectroniSafe/ElectroniSafe-Terrain/releases/latest"><img alt="Version" src="https://img.shields.io/github/v/release/ElectroniSafe/ElectroniSafe-Terrain?label=version&color=0b7a3e"></a>
  <a href="LICENSE"><img alt="AGPL-3.0 licence" src="https://img.shields.io/badge/licence-AGPL--3.0-blue"></a>
  <a href="https://github.com/ElectroniSafe/ElectroniSafe-Terrain/actions/workflows/ci.yml"><img alt="Tests and checks" src="https://github.com/ElectroniSafe/ElectroniSafe-Terrain/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Node.js 24 or later" src="https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white">
  <a href="https://portail.electronisafe.cloud/terrain/essai"><img alt="14-day free trial" src="https://img.shields.io/badge/free%20trial-14%20days-34d399"></a>
  <img alt="Software designed in France" src="https://img.shields.io/badge/software-designed%20in%20France-002395">
</p>

<p align="center">
  <a href="https://terrain.electronisafe.cloud/">Website</a> ·
  <a href="https://portail.electronisafe.cloud/terrain/essai">Free trial (in French)</a> ·
  <a href="https://youtu.be/95tMn4Yhw1M">What’s new in 0.8 (video, in French)</a> ·
  <a href="docs/videos/ElectroniSafe-Terrain-installation.mp4">Installation video (in French)</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="https://github.com/ElectroniSafe/ElectroniSafe-Terrain/discussions">Discussions</a>
</p>

**ElectroniSafe Terrain is field-service software for intrusion alarm and video surveillance installers: it tracks installed sites and maintenance visits, from the daily route to the invoice.** The manager plans from the office, each technician finds the day’s work on a phone, and the customer signs the report on site. Free software (AGPL-3.0), designed in France by [ElectroniSafe](https://electronisafe.cloud/).

> **Terrain is available in French only**: the interface, the user guides, the videos and the free trial are in French, and there is no English interface yet. This page is an English summary; the screenshots show the French interface, and the detailed documentation in `docs/` is in French.

<p align="center">
  <a href="https://youtu.be/95tMn4Yhw1M"><img alt="Watch what’s new in version 0.8 on YouTube (1 min 55 s)" src="docs/videos/ElectroniSafe-Terrain-nouveautes-08.jpg" width="820"></a><br>
  <sub>▶ What’s new in version 0.8 (1 min 55 s, in French) · real footage of the software with fictitious data · <a href="https://youtu.be/_rHxN8TU9kA">version 0.5 overview</a></sub>
</p>

## What Terrain does

### In the office

- **Customers and sites**: one record per paying customer and as many sites as needed, each with its own contacts, equipment, contracts and history.
- **Installed equipment**: model catalogue, serial numbers and QR codes, locations, SIM cards, battery replacement dates.
- **Contracts**: due dates, planned visits per year, automatically created maintenance visits, renewals and payment reminders.
- **Scheduling and routes**: visits to assign, slot conflict checks, driving routes computed on real addresses (French IGN public services in France), multi-week planning.
- **Reports**: visit reports frozen at closing, PDF with photos, customer signature, sending by e-mail.
- **Invoicing**: numbered invoices and credit notes, archived PDFs, payment tracking.

![Manager dashboard (interface in French), demonstration data](docs/images/tableau-de-bord.jpg)

![A technician’s route proposed on the map (interface in French), demonstration data](docs/images/planning-tournee.jpg)

<sub>Screenshots of the French interface (the only language available), demonstration data.</sub>

### On the technician’s phone

Terrain opens in the browser or from a home-screen icon (installable web app), with no app store. The technician sees the route, opens directions in Waze, Google Maps or Apple Maps, records each equipment line, adds photos, scans a serial number and gets the customer’s signature. **No signal on site or in a basement?** The day’s route is taken offline, encrypted on the phone; timer, work, signature and closing all work without a network, and the report is sent once the connection is back. Terrain collects no technician location data.

![Today’s route, the visit, signature and offline route on a phone](docs/images/telephone-en.png)

### For the customer

A **customer portal** per site, opened with a time-limited link: appointments to confirm, reports, contracts and documents, support requests.

<p align="center"><img alt="Customer portal on a phone: appointments and reports" src="docs/images/espace-client-en.png" width="560"></p>

## New in version 0.8

Version 0.8 adds a **customisable workspace that is turned off by default**: without activation, Terrain behaves like 0.7, with the same database, screens and routes. To turn it on, set `TERRAIN_EXTENSIONS=1`, `TERRAIN_SUITE=1` and `TERRAIN_SIMPLICITE=1`, or start `node server.js --extensions --suite --simplicite`. To try it on fictitious in-memory data, run `node scripts/essai.js --simplicite`. Full guide (French): [Customisable workspace](docs/SIMPLICITE.md).

- **My day** for technicians: today’s visits, resume, instructions, morning load, guided visit, on-device dictation and photo comparison.
- **Manager’s desk**: daily counters, visit dispatch, invoices and orders to prepare, installation templates, profitability per customer.
- **Customer space on the phone**: revocable assistance QR label per site, with named sign-in, appointment confirmation and quote request.
- **Nearby maintenance**: a due maintenance that fits the technician’s free time, without GPS, proposed to the manager or taken after the customer agrees.
- **Personalisation**: Essential, Team or Full menus, favourites, page order and light or dark theme.

## New in version 0.7

Version 0.7 adds a **business suite that is turned off by default**: without activation, Terrain behaves like 0.6, with the same database, screens and routes. To turn it on, set both `TERRAIN_EXTENSIONS=1` and `TERRAIN_SUITE=1`, or start `node server.js --extensions --suite`. To try it on fictitious in-memory data, run `node scripts/essai.js --suite`; entries are lost when the process stops. Full guide (French): [Business suite](docs/SUITE.md).

- **Customer relations**: named per-site customer accounts, request threads, appointment proposals, departure or delay notices, feedback on reports.
- **[Studies and projects](docs/CHANTIERS.md)**: from prospect to survey, sizing, tiered quote, phased project, tests and handover with snag clearance.
- **[Contracts and organisation](docs/ENGAGEMENTS.md)**: framework contracts, call-outs and support with deadlines, qualifications, on-call duty, replacements, staged invoicing and payment reminders prepared without sending.
- **[Equipment and workshop](docs/PATRIMOINE.md)**: technical file, procedures, depots, loans, repairs, inventories and recalled batches.
- **Handovers and controls**: visit handover, access review, tracking of data subject requests, purge summary, import and duplicate checks.

Each record has its own retention period and is deleted automatically: see the [register of business tools](docs/REGISTRE-EXTENSIONS.md). No employee location tracking.

## New in version 0.6

Version 0.6 adds business tools that are **turned off by default**: without activation, Terrain behaves like 0.5. To turn them on, start `node server.js --extensions` or set `TERRAIN_EXTENSIONS=1` in the service environment. To try them on fictitious in-memory data, run `node scripts/essai.js` (or **Essai-06.cmd** on Windows); entries are lost when the process stops. Guides are in French.

- **[Dashboard and routes](docs/PILOTAGE.md)**: overdue work, renewals, unpaid invoices, urgent call-outs, purchases to plan and unbilled visits on one board; inserting an urgent job and grouping the visits of an area, compared before the manager approves anything.
- **[Equipment log, floor plans and handover](docs/PARC.md)**: health log per installation, QR labels without confidential data, plans per building and floor, signed handover report, which the manager can cancel with a reason.
- **[Sales and forecasts](docs/COMMERCE.md)**: detailed quotes, from request to quote, job and invoice without re-entry, profitability per customer, twelve-month forecast, contract price review, accounting export.
- **[Purchasing, fleet and assignments](docs/LOGISTIQUE.md)**: supplier orders and deliveries, warranties, batch tracking, vehicles with manually entered mileage, subcontractors on temporary assignment accounts.
- **[Local exchanges](docs/ECHANGES.md)** with separate services, optional and turned off by default.

Each new record has its own retention period and is deleted automatically: see the [register of business tools](docs/REGISTRE-EXTENSIONS.md). Turning the tools off hides the screens without deleting records that are still valid. No employee location tracking.

## New in version 0.5

- **Invoicing**: numbered invoices and credit notes, shared in the customer portal, payment tracking.
- **Customer portal** per site, with a time-limited link.
- **Stock** in the depot and in each van, with the day’s loading prepared from the visits.
- **Multi-week planning**: maintenance spread across technicians, simulated first and then approved by the manager.
- **Inspections and after-sales follow-up**, site plans, SIM subscriptions, customer and site import, supplier libraries.
- **Complete visit without network**: install and replace devices, timer, signature and closing offline.
- **Shifts and assignments**: clock-in, breaks and return, accounts limited to the dates of an assignment.

![Invoicing, van loading, inspections and after-sales](docs/images/outils-05-en.png)

Full details are in the [changelog](CHANGELOG.md) (French).

## Hosted or self-hosted

The same software comes in two forms, with the same features.

|                           | Hosted by ElectroniSafe                                                                                                                  | Free software, self-hosted                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Getting started           | workspace created automatically in a few minutes                                                                                         | install on your server (Windows, Linux or macOS, Node.js 24 or later)                         |
| Price                     | subscription per company, not per technician ([pricing](https://terrain.electronisafe.cloud/#tarifs)), 14-day free trial, no credit card | free, no subscription, no user limit                                                          |
| Data                      | hosted in the European Union, a separate encrypted database and service per company                                                      | on your server                                                                                |
| Backups and updates       | every night, included                                                                                                                    | your responsibility                                                                           |
| Phone access (HTTPS)      | ready                                                                                                                                    | domain name, certificate and reverse proxy to set up                                          |
| Sending reports by e-mail | already configured                                                                                                                       | your SMTP relay                                                                               |
| SMS reminders             | not offered yet                                                                                                                          | possible with your own SMS provider ([guide](docs/SMS.md), French)                            |
| Full data export          | at any time, encrypted archive                                                                                                           | at any time, encrypted archive                                                                |
| Support                   | ElectroniSafe team                                                                                                                       | community ([Discussions](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/discussions)) |

## Quick start (self-hosted)

**Windows**: install [Node.js](https://nodejs.org/) 24 or later, download the [latest release](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/releases/latest), extract the archive, then double-click **Demo.cmd** for the demonstration or **Demarrer.cmd** for your own workspace. Modules are installed automatically on first launch. Step by step on video: [installing on Windows (4 min, in French)](docs/videos/ElectroniSafe-Terrain-installation.mp4).

**Linux or macOS**:

```sh
npm ci --include=optional --ignore-scripts
node server.js --demo   # demonstration on http://127.0.0.1:4318
node server.js          # your workspace on http://127.0.0.1:4317
```

The demonstration contains fictitious examples: never enter real data in it. To open your own workspace, give phones HTTPS access, and handle security, backups and updates, follow the [full installation guide](docs/INSTALLATION.md) (French).

## FAQ

**Who is Terrain for?**
Companies that install and maintain intrusion alarms and video surveillance, from a one-person business to a team of several technicians. One Terrain installation serves one company.

**Do phones need an app?**
No. Terrain opens in the phone’s browser and can be added to the home screen.

**What happens without a network at the customer’s site?**
The day’s route is prepared in advance and encrypted on the phone. The visit can be completed up to signature and closing; confirmed closings are sent when the network is back.

**Are technicians tracked?**
No. The directions button simply opens the phone’s navigation app with the site address. Terrain collects no location data.

**Where is my data, and can I get it back?**
Hosted version: in the European Union, in an encrypted database for your company only; a data processing agreement is provided when the workspace is opened. Self-hosted: on your server. In both cases the manager can [export all data](docs/EXPORT.md) in an encrypted archive, with or without a subscription.

**What data goes to external services?**
In France, only addresses and coordinates are sent to IGN public services to place sites and compute routes, never a name or a report. See [data sent](docs/DONNEES.md) (French).

**Does Terrain work outside France?**
The software does, but address geocoding and key-free routing rely on IGN, which covers France. Elsewhere, [mapping services](docs/TOURNEES.md) are configured on the server.

**Are SMS reminders available?**
In the self-hosted version, SMS invitations and reminders work with a provider you declare ([SMS guide](docs/SMS.md)). They are not offered in the hosted version yet.

**Does Terrain replace accounting software?**
No. It produces PDF invoices and credit notes and tracks payments. Accounting and regulated electronic invoice transmission are not included.

**How do I upgrade from 0.7 to 0.8?**
Make a backup with 0.7 **before** installing 0.8. Version 0.8 adds no table and, without `TERRAIN_SIMPLICITE`, keeps the 0.7 interface and routes. See [Updating and rolling back](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière) (French).

**How do I upgrade from 0.6 to 0.7?**
Make a backup with 0.6 **before** installing 0.7. Version 0.7 adds no table and, without `TERRAIN_SUITE`, keeps the 0.6 database. See [Updating and rolling back](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière) (French).

**How do I upgrade from 0.5 to 0.6?**
Make a backup with 0.5 **before** installing 0.6. Without turning on the business tools, the database stays as in 0.5. See [Updating and rolling back](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière) (French).

**How do I upgrade from 0.4 to 0.5?**
Stop the server and make a backup with 0.4 **before** installing 0.5, then follow [Updating and rolling back](docs/DONNEES.md#mettre-à-jour-et-revenir-en-arrière) (French).

## Contributing, security, licence

- Questions and ideas: [Discussions](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/discussions). Bugs: [issues](https://github.com/ElectroniSafe/ElectroniSafe-Terrain/issues/new/choose), with fictitious data only.
- Contributing code or documentation: [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md) (French).
- Security vulnerabilities: never in public, write to [security@electronisafe.fr](mailto:security@electronisafe.fr) ([policy](SECURITY.md)).
- Code under [GNU AGPL-3.0-only](LICENSE). The “ElectroniSafe Terrain” name and logo remain the property of ElectroniSafe and are not covered by the code licence.

ElectroniSafe SAS · La Bâthie (Savoie), France · [electronisafe.cloud](https://electronisafe.cloud/)
