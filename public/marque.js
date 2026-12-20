// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Marque = (() => {
  // Le filet utilise la couleur exacte. Les titres gardent un contraste de
  // 4,5:1 sur fond blanc, y compris si la teinte choisie est très claire.
  function ink(color) {
    const rgb = color
      .slice(1)
      .match(/../g)
      .map((pair) => Number.parseInt(pair, 16));
    const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    for (let n = 100; n >= 0; n--) {
      const pixels = rgb.map((c) => Math.round((c * n) / 100));
      const [r, g, b] = pixels.map((c) => linear(c / 255));
      if (1.05 / (0.05 + 0.2126 * r + 0.7152 * g + 0.0722 * b) >= 4.5)
        return '#' + pixels.map((c) => c.toString(16).padStart(2, '0')).join('');
    }
    return '#000000';
  }
  function decorate(sheet, job) {
    const brand = job.snapshot?.brand;
    if (!sheet || !brand) return;
    const header = sheet.querySelector('.reportHeader');
    if (/^#[\da-f]{6}$/i.test(brand.color)) header.style.borderBottomColor = brand.color;
    if (/^#[\da-f]{6}$/i.test(brand.ink))
      for (const h of sheet.querySelectorAll('h2')) h.style.color = brand.ink;
    if (brand.logoId) {
      const image = document.createElement('img');
      image.alt = 'Logo de l’entreprise';
      image.className = 'report-logo';
      image.style.cssText =
        'max-width:min(100%,180px);max-height:64px;object-fit:contain;display:block;margin-bottom:8px';
      image.src = '/api/marque/logo/' + encodeURIComponent(job.id);
      header.querySelector('strong').prepend(image);
    }
  }
  async function resize(file) {
    if (file.size > 8 * 1024 * 1024) throw Error('Choisissez un JPEG de 8 Mio maximum.');
    const signature = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    if (signature[0] !== 255 || signature[1] !== 216 || signature[2] !== 255)
      throw Error('Importez un fichier JPEG.');
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw Error('Image illisible. Choisissez un autre JPEG.');
    }
    try {
      const scale = Math.min(1, 720 / bitmap.width, 240 / bitmap.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.92, 0.82, 0.7]) {
        const url = canvas.toDataURL('image/jpeg', quality);
        if (url.startsWith('data:image/jpeg;base64,') && url.length <= 240 * 1024 + 23) return url;
      }
      throw Error('Logo trop lourd après réduction. Essayez une image plus simple.');
    } finally {
      bitmap.close();
    }
  }
  async function open() {
    if (!admin) return;
    show('Présentation des rapports', '<div id="brand-root"><p>Chargement…</p></div>', null, 'wide');
    const root = $('#brand-root');
    const active = () => root.isConnected && admin;
    try {
      const state = await request('marque/state');
      if (!active()) return;
      root.innerHTML = `<p>Ces réglages s’appliqueront aux prochaines clôtures. Les rapports déjà archivés conservent leur présentation.</p>
   <form id="brand-form"><fieldset class="grid" ${db.suspended ? 'disabled' : ''}>
    ${field('image', 'Logo JPEG (8 Mio maximum)', '', 'file', 'accept=".jpg,.jpeg,image/jpeg"')}
    ${field('color', 'Couleur de marque', state.color, 'color', 'required style="height:46px;padding:4px"')}
    <div class="span"><button id="brand-remove" class="btn slim" type="button">Retirer le logo</button></div>
   </fieldset>
   <p>L’image est réduite sur cet appareil à 720 × 240 pixels maximum. Les titres sont assombris si nécessaire pour rester lisibles.</p>
   <div aria-label="Aperçu de la présentation" style="border-radius:8px;padding:20px;background:white;color:#102341">
    <div class="reportHeader"><strong><img alt="Logo de l’entreprise" id="brand-image" style="display:none;max-width:min(100%,180px);max-height:64px;object-fit:contain;margin-bottom:8px">${esc(db.company)}</strong><small>Exemple</small></div>
    <h2>Rapport de maintenance</h2><h3 id="brand-heading">Travaux réalisés</h3>
   </div><p class="error" role="alert"></p>
   ${db.suspended ? '' : `<div class="actions">${state.custom ? '<button id="brand-reset" class="btn" type="button">Présentation par défaut</button>' : ''}<button type="submit" class="btn primary">Enregistrer la présentation</button></div>`}
   </form>`;
      const form = $('#brand-form'),
        f = form.elements,
        image = $('#brand-image'),
        remove = $('#brand-remove');
      let logo,
        busy = false,
        reading = false;
      function preview() {
        root.querySelector('.reportHeader').style.borderBottomColor = f.color.value;
        $('#brand-heading').style.color = ink(f.color.value);
      }
      function imagePreview() {
        const src = logo === undefined && state.logo ? '/api/marque/logo/current' : logo;
        if (src) image.src = src;
        else image.removeAttribute('src');
        image.style.display = src ? 'block' : 'none';
        remove.disabled = !src;
      }
      f.color.oninput = preview;
      imagePreview();
      preview();
      if (db.suspended) return;
      remove.onclick = () => {
        f.image.value = '';
        reading = false;
        logo = null;
        editing = true;
        imagePreview();
      };
      f.image.onchange = async () => {
        const file = f.image.files[0];
        if (!file) return;
        reading = true;
        root.querySelector('.error').textContent = '';
        try {
          const reduced = await resize(file);
          if (!active() || f.image.files[0] !== file) return;
          logo = reduced;
          imagePreview();
        } catch (error) {
          if (active() && f.image.files[0] === file) failure(error);
        } finally {
          if (f.image.files[0] === file) reading = false;
        }
      };
      async function save(reset) {
        if (busy) return;
        if (reading) return failure(Error('Attendez la fin de la réduction de l’image.'));
        if (reset && !confirm('Rétablir la présentation par défaut sans logo pour les prochains rapports ?'))
          return;
        busy = true;
        try {
          await request(
            'marque/save',
            reset
              ? { version: state.version, reset: true }
              : { version: state.version, color: f.color.value, logo },
          );
          if (active()) {
            hide();
            toast('Présentation enregistrée pour les prochains rapports');
          }
        } catch (error) {
          if (active()) failure(error);
        } finally {
          busy = false;
        }
      }
      form.onsubmit = (e) => {
        e.preventDefault();
        save(false);
      };
      if ($('#brand-reset')) $('#brand-reset').onclick = () => save(true);
    } catch (error) {
      if (active()) failure(error);
    }
  }
  return { ink, open, decorate };
})();
if (typeof module !== 'undefined') module.exports = { ink: Marque.ink };
