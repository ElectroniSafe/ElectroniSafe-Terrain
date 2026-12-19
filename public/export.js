// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const ExportEntreprise = (() => {
  const filename = 'Entreprise.terrain';
  async function download(phrase, form) {
    const status = form.querySelector('[role="status"]');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    modal.addEventListener('close', cancel, { once: true });
    try {
      const handle = window.showSaveFilePicker
        ? await window.showSaveFilePicker({ suggestedName: filename })
        : null;
      if (!form.isConnected) return;
      status.textContent = 'Préparation du fichier chiffré… Gardez cette fenêtre ouverte.';
      const response = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ phrase }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw Error(result.error || 'Export indisponible. Reconnectez-vous et réessayez.');
      }
      if (!response.body || response.headers.get('content-type') !== 'application/octet-stream')
        throw Error('Réponse inattendue. Vérifiez votre connexion.');
      if (handle) {
        await response.body.pipeTo(await handle.createWritable(), { signal: controller.signal });
      } else {
        const link = document.createElement('a');
        link.download = filename;
        link.href = URL.createObjectURL(await response.blob());
        form.append(link);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
      status.textContent = handle
        ? 'Archive enregistrée. Vérifiez sa lecture avec l’outil d’ouverture.'
        : 'Téléchargement demandé. Vérifiez sa présence et sa lecture avant de quitter Terrain.';
    } catch (error) {
      controller.abort();
      status.textContent = '';
      if (!form.isConnected || error.name === 'AbortError') return;
      if (error instanceof TypeError)
        throw Error('Export interrompu. Écartez tout fichier incomplet et réessayez.');
      throw error;
    } finally {
      modal.removeEventListener('close', cancel);
    }
  }
  function open() {
    if (!admin) return;
    const attrs = 'required minlength="16" maxlength="256" autocomplete="new-password"';
    show(
      'Exporter l’entreprise',
      `<form id="export-entreprise">
   <p>Téléchargez les fiches, contrats, interventions, rapports PDF, signatures, photos et archives encore conservés. Cet export confidentiel sera inscrit au journal.</p>
   <p>Choisissez une phrase unique de 16 caractères minimum et conservez-la séparément. <strong>En cas de perte, la phrase ne pourra pas être récupérée.</strong></p>
   ${field('phrase', 'Phrase de chiffrement', '', 'password', attrs + ' autofocus', true)}
   ${field('confirmation', 'Confirmer la phrase', '', 'password', attrs, true)}
   <h3>Ouvrir l’archive hors ligne</h3>
   <p><a href="/ouvrir-export.js" download="ouvrir-export.js">Télécharger l’outil d’ouverture</a> avant la fin de votre accès. Sur un ordinateur avec Node.js 24 ou plus récent, placez les deux fichiers ensemble puis exécutez <code>node ouvrir-export.js Entreprise.terrain</code>. Saisissez la phrase à la demande. Ouvrez ensuite le fichier TAR et lisez LIRE-MOI.txt.</p>
   ${window.showSaveFilePicker ? '' : '<p>Pour une grande archive, privilégiez Chrome ou Edge sur ordinateur afin d’écrire directement sur le disque.</p>'}
   ${errorBox}<p role="status" aria-live="polite"></p>
   <div class="actions">${btn('close', 'Retour')}${submit('Exporter et chiffrer', 'save')}</div></form>`,
      settings,
    );
    const form = $('#export-entreprise');
    onSubmit(form, async ({ phrase, confirmation }) => {
      form.querySelector('.error').textContent = '';
      form.querySelector('[role="status"]').textContent = '';
      if (phrase !== confirmation) throw Error('Les deux phrases doivent être identiques.');
      if (phrase.trim().length < 16) throw Error('Utilisez au moins 16 caractères.');
      form.reset();
      await download(phrase, form);
    });
  }
  return { settings: () => (admin ? btn('export-entreprise', 'Exporter l’entreprise', 'save') : ''), open };
})();
