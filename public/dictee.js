// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Ne jamais démarrer une reconnaissance autorisée à traiter l’audio à distance.
const Dictee = (() => {
  async function local(api) {
    if (
      typeof api !== 'function' ||
      typeof api.available !== 'function' ||
      !('processLocally' in api.prototype)
    )
      return null;
    const state = await api.available({ langs: ['fr-FR'], processLocally: true });
    if (state !== 'available') return null;
    const engine = new api();
    engine.lang = 'fr-FR';
    engine.processLocally = true;
    engine.continuous = false;
    engine.interimResults = false;
    if (engine.processLocally !== true) return null;
    return engine;
  }
  let active;
  function bind(input, normal = 'Dicter la conclusion') {
    if (!input) return;
    const guided = typeof db !== 'undefined' && !!db?.simplicite;
    const line = document.createElement('div');
    line.className = 'metier-bar';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn slim';
    button.textContent = normal;
    const note = document.createElement('small');
    note.setAttribute('role', 'status');
    line.append(button, note);
    input.closest('label').after(line);
    const dialog = input.closest('dialog');
    let running;
    const abort = () => {
      if (!running) return;
      if (!guided) return running.abort();
      const engine = running;
      // Un moteur arrêté en arrière-plan peut ne jamais notifier la fin.
      done();
      note.textContent = 'Dictée interrompue.';
      engine.abort();
    };
    const watch = new MutationObserver(() => {
      if (!input.isConnected) abort();
    });
    function done() {
      if (active === running) active = null;
      running = null;
      watch.disconnect();
      button.textContent = normal;
      dialog?.removeEventListener('close', abort);
      document.removeEventListener('visibilitychange', abort);
    }
    button.onclick = async () => {
      if (running) {
        running.stop();
        return;
      }
      button.disabled = true;
      try {
        const engine = await local(window.SpeechRecognition || window.webkitSpeechRecognition);
        if (!engine) {
          note.textContent =
            'Dictée locale française indisponible sur cet appareil. La saisie au clavier reste possible.';
          return;
        }
        if (!input.isConnected || !dialog?.open || (guided && document.hidden)) return;
        if (guided && active) {
          note.textContent = 'Terminez d’abord la dictée en cours.';
          return;
        }
        running = engine;
        if (guided) active = engine;
        watch.observe(dialog, { childList: true, subtree: true });
        dialog.addEventListener('close', abort);
        document.addEventListener('visibilitychange', abort);
        button.textContent = 'Arrêter la dictée';
        note.textContent = 'Écoute sur cet appareil. Relisez le texte avant de signer.';
        engine.onend = () => {
          if (running === engine) {
            done();
            if (note.textContent.startsWith('Écoute')) note.textContent = 'Dictée terminée.';
          }
        };
        engine.onerror = () => {
          if (guided) {
            if (running !== engine) return;
            done();
          }
          note.textContent = 'Dictée interrompue ou microphone indisponible.';
        };
        engine.onresult = (e) => {
          if (!dialog.open || !input.isConnected || running !== engine || document.hidden) return;
          const spoken = Array.from(e.results)
            .filter((r) => r.isFinal)
            .map((r) => r[0].transcript.trim())
            .join(' ');
          if (!spoken) return;
          const text = [input.value.trimEnd(), spoken].filter(Boolean).join(' ');
          if (text.length > input.maxLength) {
            note.textContent = 'Texte trop long. La dictée n’a pas été ajoutée.';
            return;
          }
          input.value = text;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          note.textContent = guided
            ? 'Texte ajouté. Relisez la saisie avant de signer.'
            : 'Texte ajouté. Relisez la conclusion avant de signer.';
        };
        engine.start();
      } catch {
        done();
        note.textContent = 'Dictée locale indisponible.';
      } finally {
        button.disabled = false;
      }
    };
  }
  return { local, bind };
})();
if (typeof module !== 'undefined') module.exports = Dictee;
