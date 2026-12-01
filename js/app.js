import { $, S, ui, cur, save, onSavePush } from './state.js';
import { addCards, refreshSessions, backfillMissingImages, loadRates } from './scryfall.js';
import { fillCfg, pull, push, exportBackup, importBackup, onSyncRender } from './sync.js';
import { renderDraftsView, renderOverview, renderCardsView, renderModal } from './views.js';
import { signIn, signUp, signInWithGoogle, signOut, onAuthChange, renderAuthBar, openAuthModal, closeAuthModal } from './auth.js';
import { $, S, ui, cur, save, onSavePush, switchUserState } from './state.js';

export function render() {
  $('#cur').value = S.cur;
  $('#rate').textContent = `Paid is entered in DKK. 1 EUR = ${(1 / S.rates.eur).toFixed(2)} DKK, 1 USD = ${(1 / S.rates.usd).toFixed(2)} DKK.`;

  const totalCardCount = S.sessions.reduce((t, s) => t + s.cards.reduce((ct, c) => ct + c.qty, 0), 0);
  $('#cardsTabBadge').textContent = totalCardCount;

  document.querySelectorAll('.tab-btn').forEach(b => {
    const on = b.dataset.tab === S.tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });

  $('#view-drafts').style.display = S.tab === 'drafts' ? '' : 'none';
  $('#view-overview').style.display = S.tab === 'overview' ? '' : 'none';
  $('#view-cards').style.display = S.tab === 'cards' ? '' : 'none';

  if (S.tab === 'drafts') {
    renderDraftsView();
  } else if (S.tab === 'overview') {
    renderOverview();
  } else if (S.tab === 'cards') {
    renderCardsView(render);
  }

  renderModal();
  save();
}

onSavePush(push);
onSyncRender(render);
onAuthChange(auth => {
  const hadGuestDrafts = !auth ? false : S.sessions.length > 0;
  const shouldImport = hadGuestDrafts && confirm(
    `You have ${S.sessions.length} draft(s) saved locally while signed out. Add them to ${auth.email}?`
  );
  switchUserState(auth?.uid || null, shouldImport);
  renderAuthBar();
  fillCfg();
  render();
  if (auth) pull();
});
document.addEventListener('dvt:rerender', render);

document.addEventListener('submit', async e => {
  if (e.target.id !== 'authForm') return;
  e.preventDefault();
  const modal = $('#authModal');
  const mode = modal.dataset.mode || 'signin';
  const email = $('#authEmail').value.trim();
  const password = $('#authPassword').value;
  const btn = $('#authSubmitBtn');
  const errEl = $('#authErr');

  btn.disabled = true;
  errEl.textContent = '';
  try {
    if (mode === 'signup') await signUp(email, password);
    else await signIn(email, password);
    $('#authPassword').value = '';
    closeAuthModal();
  } catch (err) {
    errEl.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

document.addEventListener('click', async e => {
  if (e.target.id === 'cardModal') {
    ui.modalKey = null;
    renderModal();
    return;
  }
  if (e.target.id === 'authModal') {
    closeAuthModal();
    return;
  }

  const t = e.target.closest('[data-act]');
  if (!t || t.tagName === 'INPUT' || t.tagName === 'SELECT') return;

  const a = t.dataset.act;
  const s = cur();

  if (a === 'openAuth') {
    openAuthModal(t.dataset.mode || 'signin');
  } else if (a === 'closeAuth') {
    closeAuthModal();
  } else if (a === 'googleSignIn') {
    const errEl = $('#authErr');
    t.disabled = true;
    errEl.textContent = '';
    try {
      await signInWithGoogle();
      closeAuthModal();
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      t.disabled = false;
    }
  } else if (a === 'signOut') {
    signOut();
  } else if (a === 'tab') {
    S.tab = t.dataset.tab;
    render();
  } else if (a === 'chartMode') {
    S.chartMode = t.dataset.mode;
    render();
  } else if (a === 'topSort') {
    S.topSort = t.dataset.sort;
    render();
  } else if (a === 'openDraftFromOverview') {
    S.active = t.dataset.id;
    S.tab = 'drafts';
    render();
  } else if (a === 'new') {
    const id = 'd' + Date.now();
    S.sessions.unshift({
      id,
      name: 'Draft ' + (S.sessions.length + 1),
      date: new Date().toISOString().slice(0, 10),
      paidDkk: 0,
      cards: []
    });
    S.active = id;
    render();
  } else if (a === 'open') {
    S.active = t.dataset.id;
    render();
  } else if (a === 'all') {
    S.active = 'ALL';
    render();
  } else if (a === 'add') {
    addCards($, render);
  } else if (a === 'refresh') {
    if (s) refreshSessions([s], $('#status2'), render);
  } else if (a === 'refreshAll') {
    refreshSessions(S.sessions, $('#statusAll'), render);
  } else if (a === 'cacheImgs') {
    backfillMissingImages($, render, false);
  } else if (a === 'flipCard') {
    e.stopPropagation();
    const k = t.dataset.key;
    if (ui.flipped.has(k)) ui.flipped.delete(k);
    else ui.flipped.add(k);
    render();
  } else if (a === 'openModal') {
    ui.modalKey = t.dataset.key;
    ui.modalFace = 0;
    renderModal();
  } else if (a === 'flipModal') {
    ui.modalFace = ui.modalFace === 1 ? 0 : 1;
    renderModal();
  } else if (a === 'closeModal') {
    ui.modalKey = null;
    renderModal();
  } else if (a === 'jumpDraft') {
    ui.modalKey = null;
    S.active = t.dataset.id;
    S.tab = 'drafts';
    render();
  } else if (a === 'export') {
    exportBackup();
  } else if (a === 'del') {
    s.cards.splice(+t.dataset.i, 1);
    render();
  } else if (a === 'delsess') {
    if (confirm('Delete this draft?')) {
      S.del[s.id] = Date.now();
      S.sessions = S.sessions.filter(x => x.id !== s.id);
      S.active = null;
      render();
    }
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (ui.modalKey) {
      ui.modalKey = null;
      renderModal();
    }
    closeAuthModal();
  }
});

document.addEventListener('input', e => {
  if (e.target.dataset.act === 'cardSearch') {
    ui.search = e.target.value;
    render();
  }
});

document.addEventListener('change', e => {
  const t = e.target;
  const a = t.dataset.act;
  const s = cur();
  if (!a) return;

  if (a === 'import') {
    importBackup(t.files[0]);
    t.value = '';
    return;
  }
  if (a === 'cur') S.cur = t.value;
  else if (a === 'qty') s.cards[+t.dataset.i].qty = Math.max(1, parseInt(t.value) || 1);
  else if (a === 'foil') s.cards[+t.dataset.i].foil = t.checked;
  else if (a === 'paid') s.paidDkk = Math.max(0, parseFloat(t.value) || 0);
  else if (a === 'name') s.name = t.value || 'Draft';
  else if (a === 'date') s.date = t.value;
  else if (a === 'cardFilter') ui.filter = t.value;
  else if (a === 'cardSort') ui.sort = t.value;
  else if (a === 'cardGroup') ui.group = t.checked;
  else return;

  render();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) pull();
});

$('#setcode').value = S.lastSet || '';
renderAuthBar();
fillCfg();
render();
loadRates(render);
pull();