/* Sari-Sari POS — renderer logic.
   One screen per job, big numbers, everything reversible until payment. */

// Atkinson Hyperlegible is designed for low vision, so it is worth having —
// but never at the cost of a slow start. Load it after the app is running;
// offline, the system fallback in styles.css simply takes over.
const typeface = document.createElement('link');
typeface.rel = 'stylesheet';
typeface.href =
  'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:wght@400;700&display=swap';
document.head.appendChild(typeface);

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const esc = (value) =>
  String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

const peso = (n) =>
  '₱' +
  Number(n || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const state = {
  products: [],
  sales: [],
  gcash: [],
  gcashFund: 0,
  gcashFundDay: '',
  gcashIn: 0,
  gcashOut: 0,
  gcashFee: 0,
  // Load bought on Shopee and sold to a client: the records, the day's figures,
  // and the profit of the day whose GCash cards are on screen.
  loads: [],
  loadTotals: null,
  loadProfitDay: 0,
  money: [],
  moneySources: [],
  moneyCounter: null,
  moneyClose: null,
  moneyIn: 0,
  moneyOut: 0,
  credit: [],
  creditPayments: [],
  cart: [],
  // The cart line the keyboard shortcuts work on, and whether its quantity box
  // is open for typing an exact figure.
  selected: -1,
  qtyEdit: false,
  holds: [],
  settings: { storeName: 'My Sari-Sari Store', lowStock: 5 },
  screen: 'sell',
  cash: '',
  editingId: null,
  editingImage: null,
  showHidden: false,
  scanHit: null,
  reportHtml: '',
  changeFund: 0,
  fundDay: '',
};

/* ------------------------------------------------------------------ sound */
let audioCtx = null;
function beep(kind) {
  if (localStorage.getItem('pos-muted') === '1') return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = kind === 'ok' ? 920 : kind === 'done' ? 660 : 220;
    const t = audioCtx.currentTime;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.16, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
  } catch (err) {
    /* sound is a bonus, never a blocker */
  }
}

function flash(good) {
  const el = document.createElement('div');
  el.className = 'scrim-flash' + (good ? '' : ' bad');
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 400);
}

/* ------------------------------------------------------------------- toast */
let toastTimer = null;

function toast(message, options = {}) {
  const box = $('#toast');
  clearTimeout(toastTimer);
  box.classList.toggle('is-error', !!options.error);
  box.innerHTML = `<span>${esc(message)}</span>`;
  if (options.action) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = options.action;
    btn.addEventListener('click', () => {
      box.hidden = true;
      if (options.onAction) options.onAction();
    });
    box.appendChild(btn);
  }
  box.hidden = false;
  toastTimer = setTimeout(() => {
    box.hidden = true;
  }, options.duration || 5000);
}

/* ------------------------------------------------------------------ confirm */
let confirmResolve = null;

function confirmBox(title, text, yesLabel) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    $('#confirmYes').textContent = yesLabel || 'Yes';
    openModal('modal-confirm');
    // "No" is the safe answer, so it starts highlighted: a stray Enter or
    // Space press backs out instead of deleting anything.
    $('#confirmNo').focus();
  });
}

function settleConfirm(value) {
  $('#modal-confirm').hidden = true;
  if (confirmResolve) {
    const done = confirmResolve;
    confirmResolve = null;
    done(value);
  }
}

// The arrow keys step between No and Yes, so the question can be answered
// without the mouse. There are only two buttons, so either direction toggles.
$('#modal-confirm').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const onNo = document.activeElement === $('#confirmNo');
  (onNo ? $('#confirmYes') : $('#confirmNo')).focus();
});

/* ---------------------------------------------------------------------- pin */
// Voiding a sale and deleting a record ask for the shop's PIN, when one has
// been set in Settings. With no PIN set nothing is asked, so the app works the
// way it always did until the shop decides to lock those two doors.
let pinResolve = null;

function askPin(title, text) {
  return new Promise((resolve) => {
    pinResolve = resolve;
    $('#pinTitle').textContent = title;
    $('#pinText').textContent = text;
    $('#pinInput').value = '';
    $('#pinError').textContent = '';
    openModal('modal-pin');
    $('#pinInput').focus();
  });
}

function settlePin(value) {
  $('#modal-pin').hidden = true;
  if (pinResolve) {
    const done = pinResolve;
    pinResolve = null;
    done(value);
  }
  focusScanner();
}

// Resolves true when there is no PIN to ask for, so callers just await this.
async function guardPin(title, text) {
  const status = await window.api.voidPinStatus();
  if (!status || !status.set) return true;
  return askPin(title, text);
}

$('#pinCancel').addEventListener('click', () => settlePin(false));

$('#pinForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const pin = $('#pinInput').value.trim();
  if (!pin) {
    $('#pinError').textContent = 'Type your PIN.';
    $('#pinInput').focus();
    return;
  }
  try {
    if (!(await window.api.checkVoidPin(pin))) {
      beep('bad');
      $('#pinError').textContent = 'That PIN is not right.';
      $('#pinInput').value = '';
      $('#pinInput').focus();
      return;
    }
  } catch (err) {
    $('#pinError').textContent = errText(err);
    return;
  }
  beep('ok');
  settlePin(true);
});

/* ------------------------------------------------------------------- modals */
function openModal(id) {
  document.getElementById(id).hidden = false;
}

function closeModal(id) {
  document.getElementById(id).hidden = true;
}

$$('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const backdrop = btn.closest('.modal-backdrop');
    if (backdrop) backdrop.hidden = true;
    focusScanner();
  });
});

// A dialog is never dismissed by a stray tap on the dark backdrop: a sale in
// progress or a half-typed product would be lost. Escape is the way out.
// It acts on the top-most dialog only — the last one left visible, since later
// dialogs stack over earlier ones — so a confirm opened over a form is
// answered first and the form stays open behind it.
function topModal() {
  const shown = $$('.modal-backdrop:not([hidden])');
  return shown.length ? shown[shown.length - 1] : null;
}

function escapeTopModal() {
  const modal = topModal();
  if (!modal) return false;
  // A confirm is waiting on an answer, so Escape has to answer it as "No" —
  // hiding it quietly would leave the caller waiting forever.
  if (modal.id === 'modal-confirm') settleConfirm(false);
  else if (modal.id === 'modal-pin') settlePin(false);
  else modal.hidden = true;
  focusScanner();
  return true;
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' && event.key !== 'Esc') return;
  if (!escapeTopModal()) return;
  event.preventDefault();
  event.stopPropagation();
});

/* ------------------------------------------------------ keyboard shortcuts */
// Everything a busy counter needs has its own key, so a sale can be rung up
// without the mouse: F1 completes the sale (opening the cash screen filled in
// with the exact total, and taking the money from inside it), F2 find an item,
// F3 check a price, F5 freeze the sale, F6 the frozen sales, F10 cancel it.
// Escape still backs out of what is open.
const sellScreenKeys = {
  F1: () => $('#completeSaleBtn').click(),
  F2: () => openPicker(),
  F3: () => openPriceCheck(),
  F5: () => freezeCurrentSale(),
  F6: () => openHolds(),
  F10: () => $('#clearCartBtn').click(),
  F11: () => openFavorites(),
};

document.addEventListener('keydown', (event) => {
  if (state.locked) return; // the activation screen owns the keyboard
  if (!/^F([1-9]|1[0-2])$/.test(event.key)) return;

  const modal = topModal();

  // In the payment screen F1 is the till key: take the money and finish.
  if (modal && modal.id === 'modal-pay') {
    if (event.key !== 'F1') return;
    event.preventDefault();
    if ($('#finishBtn').disabled) {
      beep('bad');
      toast('The cash given is short of the total.');
      return;
    }
    $('#finishBtn').click();
    return;
  }

  // Any other dialog (a form, a confirm, an old receipt) keeps its keys.
  if (modal || state.screen !== 'sell') return;

  const action = sellScreenKeys[event.key];
  if (!action) return;
  event.preventDefault();

  if (['F1', 'F5', 'F10'].includes(event.key) && !state.cart.length) {
    beep('bad');
    toast('The cart is empty.');
    return;
  }
  action();
});

function focusScanner() {
  if (state.screen !== 'sell') return;
  if ($$('.modal-backdrop:not([hidden])').length) return;
  $('#scanInput').focus();
}

/* -------------------------------------------------------------------- cart */
// Same rules as the main process: a product can carry a bundle offer ("3 for
// ₱5"), and a line is charged as whole bundles at that price plus whatever is
// left over at the single price. The offer travels with the cart line and then
// with the sale, so an old receipt still reads the way the customer paid.
function bundleOffer(line) {
  const qty = Math.round(Number(line && line.bundleQty) || 0);
  const price = Number(line && line.bundlePrice) || 0;
  if (qty < 2 || price <= 0) return null;
  return { qty, price };
}

function bundleSplit(line) {
  const offer = bundleOffer(line);
  const qty = Math.max(0, Math.round(Number(line && line.qty) || 0));
  if (!offer) return { offer: null, groups: 0, rest: qty };
  const groups = Math.floor(qty / offer.qty);
  return { offer, groups, rest: qty - groups * offer.qty };
}

function lineTotal(line) {
  const { offer, groups, rest } = bundleSplit(line);
  const unit = Number(line && line.price) || 0;
  const total = offer ? groups * offer.price + rest * unit : rest * unit;
  return Math.round(total * 100) / 100;
}

function cartUnitText(line) {
  const { offer, groups, rest } = bundleSplit(line);
  const unit = peso(Number(line.price) || 0);
  if (!offer) return `${unit} each`;
  const bundle = `${offer.qty} for ${peso(offer.price)}`;
  if (!groups) return `${unit} each · ${bundle}`;
  return rest ? `${bundle} + ${rest} × ${unit}` : bundle;
}

function cartTotal() {
  return Math.round(state.cart.reduce((sum, line) => sum + lineTotal(line), 0) * 100) / 100;
}

function cartCount() {
  return state.cart.reduce((sum, line) => sum + line.qty, 0);
}

function renderCart() {
  const list = $('#cartList');
  const count = cartCount();
  $('#cartCount').textContent = count === 1 ? '1 item' : `${count} items`;
  $('#totalAmount').textContent = peso(cartTotal());
  $('#completeSaleBtn').disabled = count === 0;
  $('#freezeBtn').disabled = count === 0;
  $('#clearCartBtn').disabled = count === 0;
  $('#cartEmpty').hidden = count > 0;

  // The keyboard always has a line to work on: the last one when nothing has
  // been picked yet, and nothing at all in an empty cart.
  if (!state.cart.length) {
    state.selected = -1;
    state.qtyEdit = false;
  } else if (state.selected < 0 || state.selected >= state.cart.length) {
    state.selected = state.cart.length - 1;
  }

  list.innerHTML = state.cart
    .map((line, index) => {
      const pic = line.image
        ? `<img class="thumb" src="${esc(window.api.pictureUrl(line.image))}" alt="" />`
        : `<div class="thumb thumb-empty">🛒</div>`;
      const selected = index === state.selected;
      const editing = selected && state.qtyEdit;
      return `
      <div class="cart-row${selected ? ' is-selected' : ''}" data-index="${index}">
        ${pic}
        <div>
          <div class="cart-name">${esc(line.name)}</div>
          <div class="cart-unit">${cartUnitText(line)}</div>
        </div>
        <div class="qty">
          <button type="button" data-act="minus" aria-label="One less" title="One less — press − on the keyboard">−</button>
          ${
            editing
              ? `<input class="qty-input" id="qtyInput" type="text" inputmode="numeric" maxlength="3" value="${line.qty}" aria-label="Quantity" />`
              : `<span class="qty-value">${line.qty}</span>`
          }
          <button type="button" data-act="plus" aria-label="One more" title="One more — press + on the keyboard">+</button>
        </div>
        <div class="cart-end">
          <div class="cart-line-total">${peso(lineTotal(line))}</div>
          <button type="button" class="row-remove" data-act="remove" aria-label="Remove ${esc(line.name)} from this sale">✕ Remove</button>
        </div>
      </div>`;
    })
    .join('');

  // The quantity box is rebuilt with its row, so it has to be focused again
  // after every redraw or the typing would land nowhere.
  if (state.qtyEdit) {
    const box = $('#qtyInput');
    if (box) {
      box.focus();
      box.select();
    }
  }
}

// An item sold as a bundle only goes in by the bundle. One scan of "3 for ₱5"
// is the offer the customer asked for, never a single piece at a part price.
function cartStep(productOrLine) {
  const offer = bundleOffer(productOrLine);
  return offer ? offer.qty : 1;
}

function addToCart(product, quiet) {
  const step = cartStep(product);
  const existing = state.cart.find((line) => line.id === product.id);
  if (existing) existing.qty += step;
  else
    state.cart.push({
      id: product.id,
      name: product.name,
      price: Number(product.price) || 0,
      bundleQty: Number(product.bundleQty) || 0,
      bundlePrice: Number(product.bundlePrice) || 0,
      image: product.image || null,
      qty: step,
    });
  // What was just added (or topped up) is the line the keys will work on.
  state.selected = state.cart.findIndex((line) => line.id === product.id);
  state.qtyEdit = false;
  renderCart();
  if (!quiet) {
    beep('ok');
    flash(true);
    toast(`Added: ${product.name}`);
  }
  focusScanner();
}

$('#cartList').addEventListener('click', (event) => {
  // A click anywhere on a row makes it the one the keyboard works on, whether
  // it landed on a button or on the line itself.
  const clickedRow = event.target.closest('.cart-row');
  if (!clickedRow) return;
  if (event.target.classList && event.target.classList.contains('qty-input')) return;
  const picked = Number(clickedRow.dataset.index);
  if (Number.isInteger(picked) && state.cart[picked]) state.selected = picked;

  // A click anywhere else leaves the quantity box; only Enter keeps the typed
  // figure, so the box closes here and the line keeps the number it had.
  state.qtyEdit = false;
  const button = event.target.closest('button[data-act]');
  if (!button) {
    renderCart();
    focusScanner();
    return;
  }
  const row = button.closest('.cart-row');
  const index = Number(row.dataset.index);
  const line = state.cart[index];
  if (!line) return;

  const act = button.dataset.act;
  const step = cartStep(line);
  if (act === 'plus') {
    line.qty += step;
  } else if (act === 'minus') {
    if (line.qty > step) line.qty -= step;
    else return removeCartLine(index);
  } else if (act === 'remove') {
    return removeCartLine(index);
  }
  renderCart();
  focusScanner();
});

function removeCartLine(index) {
  const [removed] = state.cart.splice(index, 1);
  state.qtyEdit = false;
  // The highlight stays on the same place in the list, which is now the next
  // line down, or the one above when the last line was taken out.
  if (state.selected > index) state.selected -= 1;
  else if (state.selected === index) state.selected = Math.min(index, state.cart.length - 1);
  renderCart();
  focusScanner();
  beep('bad');
  toast(`Removed: ${removed.name}`, {
    action: 'Undo',
    onAction: () => {
      state.cart.splice(index, 0, removed);
      state.selected = index;
      renderCart();
      focusScanner();
    },
  });
}

/* ---------------------------------------------- cart keyboard shortcuts */
// With the scan box empty the cart can be worked without the mouse: + and −
// change the highlighted line, ↑ ↓ move the highlight, Delete (or Backspace)
// takes the line out, and F4 — or the keypad's * — opens a box for an exact
// quantity. Nothing is taken while a barcode or a name is being typed into the
// box, so scanning is untouched. F4 is used rather than a letter so that a
// search starting with that letter can still be typed.
function scanBoxEmpty() {
  return !$('#scanInput').value.trim();
}

function ensureSelected() {
  if (state.selected >= 0 && state.selected < state.cart.length) return state.selected;
  state.selected = state.cart.length - 1;
  return state.selected;
}

function openQtyEdit(index) {
  state.selected = index;
  state.qtyEdit = true;
  renderCart();
}

// Enter sets the quantity, Escape or leaving the box gives up what was typed.
function applyQtyInput() {
  if (!state.qtyEdit) return;
  const line = state.cart[state.selected];
  const box = $('#qtyInput');
  const qty = box ? Math.round(Number(box.value)) : NaN;
  state.qtyEdit = false;
  if (line && Number.isFinite(qty) && qty >= 1) {
    line.qty = Math.min(999, qty);
    beep('ok');
  } else if (line) {
    beep('bad');
    toast('The quantity must be 1 or more.', { error: true });
  }
  renderCart();
  focusScanner();
}

/* -------------------------------------------------- favourite-item hotkeys */
// Ctrl+1 … Ctrl+9 drops that item straight into the cart, so the few things
// that sell all day never need scanning. Which item holds which key is chosen in
// the product form, and the key is shown on its inventory row and in the Find
// item by name list. A key with nothing on it does nothing at all.
document.addEventListener('keydown', (event) => {
  if (!event.ctrlKey || event.metaKey || event.altKey) return;
  if (!/^[1-9]$/.test(event.key)) return;
  if (state.locked) return;
  if (topModal()) return;
  if (state.screen !== 'sell') return;
  const product = state.products.find((p) => Number(p.favKey) === Number(event.key));
  if (!product) return;
  event.preventDefault();
  addToCart(product);
});

document.addEventListener('keydown', (event) => {
  if (state.locked) return;
  if (topModal()) return;
  if (state.screen !== 'sell') return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (state.qtyEdit) return; // the quantity box owns the keyboard

  const active = document.activeElement;
  const typing =
    active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
  // Typing in the scan box is typing, unless it is still empty: a barcode or a
  // product name must never be mistaken for a shortcut.
  if (typing && !(active === $('#scanInput') && scanBoxEmpty())) return;

  const up = event.key === '+' || event.key === '=';
  const down = event.key === '-' || event.key === '_';
  const move = event.key === 'ArrowUp' || event.key === 'ArrowDown';
  const remove = event.key === 'Delete';
  const qty = event.key === 'F4' || event.key === '*';
  if (!up && !down && !move && !remove && !qty) return;
  if (!state.cart.length) return;

  event.preventDefault();
  const index = ensureSelected();

  if (qty) return openQtyEdit(index);
  if (remove) return removeCartLine(index);

  if (move) {
    const step = event.key === 'ArrowDown' ? 1 : -1;
    state.selected = Math.min(state.cart.length - 1, Math.max(0, index + step));
    renderCart();
    return;
  }

  const line = state.cart[index];
  if (!line) return;
  const step = cartStep(line);
  if (up) line.qty += step;
  else if (line.qty > step) line.qty -= step;
  else return removeCartLine(index);
  renderCart();
});

$('#cartList').addEventListener('keydown', (event) => {
  if (!event.target.classList || !event.target.classList.contains('qty-input')) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    applyQtyInput();
  } else if (event.key === 'Escape' || event.key === 'Esc') {
    event.preventDefault();
    state.qtyEdit = false;
    renderCart();
    focusScanner();
  }
});

// Clicking somewhere else without pressing Enter gives the typed figure up. The
// redraw waits a tick so a click on the line's own + or − still lands first.
$('#cartList').addEventListener('focusout', (event) => {
  if (!event.target.classList || !event.target.classList.contains('qty-input')) return;
  setTimeout(() => {
    if (!state.qtyEdit) return;
    state.qtyEdit = false;
    renderCart();
  }, 0);
});

$('#clearCartBtn').addEventListener('click', async () => {
  if (!state.cart.length) return;
  const ok = await confirmBox(
    'Cancel this sale?',
    `You are about to throw away ${cartCount()} item(s) and a total of ${peso(cartTotal())}.`,
    'Yes, cancel it'
  );
  if (!ok) return;
  state.cart = [];
  renderCart();
  focusScanner();
  toast('The sale was cancelled.');
});

/* ------------------------------------------------------------ price check */
function openPriceCheck() {
  $('#priceCode').value = '';
  priceSelectedId = null;
  $('#priceCard').hidden = true;
  $('#priceStatus').hidden = true;
  $('#priceResults').hidden = true;
  $('#priceResults').innerHTML = '';
  openModal('modal-price');
  setTimeout(() => $('#priceCode').focus(), 30);
}

// A price check accepts either a barcode or part of a name, so the shopkeeper
// can answer "how much is the coke?" without knowing the code.
function priceMatches(raw) {
  const query = String(raw || '').trim();
  if (!query) return [];
  const code = query.replace(/[\s-]/g, '');
  const needle = query.toLowerCase();
  // Hidden items are not being sold, so the price checker leaves them out too.
  const visible = state.products.filter((p) => !p.hidden);

  const byCode = visible.find((p) => String(p.barcode || '').trim() === code);
  if (byCode) return [byCode];

  // A barcode half-typed by hand: let a few digits narrow it down.
  if (/^\d{3,}$/.test(code)) {
    const partial = visible.filter((p) => String(p.barcode || '').trim().startsWith(code));
    if (partial.length) return partial;
  }

  return visible.filter(
    (p) =>
      p.name.toLowerCase().includes(needle) || String(p.barcode || '').trim() === code
  );
}

let priceSelectedId = null;

function showPrice(product) {
  priceSelectedId = product.id;
  const stock = Number(product.stock) || 0;
  const low = product.lowStock != null ? product.lowStock : state.settings.lowStock;
  $('#priceName').textContent = product.name;
  $('#priceAmount').textContent = peso(product.price);
  $('#priceMeta').textContent =
    stock === 0
      ? 'Out of stock'
      : stock <= low
        ? `Only ${stock} left`
        : `${stock} in stock`;
  $('#priceMeta').className = 'price-meta ' + (stock === 0 ? 'stock-out' : stock <= low ? 'stock-low' : 'stock-ok');

  const pic = $('#pricePic');
  const wrap = $('#pricePicWrap');
  if (product.image) {
    pic.src = window.api.pictureUrl(product.image);
    wrap.hidden = false;
  } else {
    wrap.hidden = true;
    pic.removeAttribute('src');
  }
  $('#priceCard').hidden = false;
}

function renderPriceResults(matches) {
  const list = $('#priceResults');
  if (matches.length < 2) {
    list.hidden = true;
    list.innerHTML = '';
    return;
  }
  list.innerHTML = matches
    .map(
      (p) => `
      <button type="button" class="picker-item price-hit${p.id === priceSelectedId ? ' is-on' : ''}" data-id="${esc(p.id)}" aria-pressed="${p.id === priceSelectedId}">
        <div class="thumb thumb-empty">🏷️</div>
        <div>
          <div class="picker-name">${esc(p.name)}</div>
          <div class="inv-meta">${esc(String(p.barcode || '').trim() || 'No barcode')}</div>
        </div>
        <div class="picker-price">${peso(p.price)}</div>
      </button>`
    )
    .join('');
  list.hidden = false;
}

function runPriceCheck(raw) {
  const query = String(raw || '').trim();
  if (!query) return;
  const status = $('#priceStatus');
  const matches = priceMatches(query);

  if (!matches.length) {
    $('#priceCard').hidden = true;
    $('#priceResults').hidden = true;
    $('#priceResults').innerHTML = '';
    status.hidden = false;
    status.className = 'pic-status is-error';
    status.textContent = `Nothing matches “${query}”. Check the spelling, or add it in Inventory first.`;
    beep('bad');
    return;
  }

  status.hidden = true;
  showPrice(matches[0]);
  renderPriceResults(matches);
  beep('ok');
}

$('#priceCheckBtn').addEventListener('click', openPriceCheck);
$('#priceGoBtn').addEventListener('click', () => runPriceCheck($('#priceCode').value));
$('#priceCode').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    runPriceCheck(event.target.value);
  }
});

// Several items matched: tap one to see its price.
$('#priceResults').addEventListener('click', (event) => {
  const hit = event.target.closest('.price-hit');
  if (!hit) return;
  const product = state.products.find((p) => p.id === hit.dataset.id);
  if (!product) return;
  showPrice(product);
  renderPriceResults(priceMatches($('#priceCode').value));
  $('#priceStatus').hidden = true;
  beep('ok');
});

/* --------------------------------------------------- frozen sales (freeze) */
async function refreshHolds() {
  state.holds = (await window.api.listHolds()) || [];
  const badge = $('#holdsCount');
  badge.textContent = String(state.holds.length);
  badge.hidden = state.holds.length === 0;
}

async function freezeCurrentSale() {
  if (!state.cart.length) return;
  const count = cartCount();
  const total = cartTotal();
  const ok = await confirmBox(
    'Freeze this sale?',
    `These ${count} item(s) and a total of ${peso(total)} will be kept here. Nothing is sold yet, and you can bring it back any time.`,
    'Yes, freeze it'
  );
  if (!ok) return;

  try {
    await window.api.freezeSale({
      label: `${count} item(s) · ${peso(total)}`,
      items: state.cart,
    });
  } catch (err) {
    beep('bad');
    flash(false);
    toast(String((err && err.message) || err), { error: true });
    return;
  }

  state.cart = [];
  renderCart();
  await refreshHolds();
  beep('done');
  flash(true);
  focusScanner();
  toast('Sale frozen. Bring it back from Frozen sales.', { duration: 6000 });
}

async function renderHolds() {
  const list = $('#holdsList');
  if (!state.holds.length) {
    list.innerHTML = `<div class="empty-state"><span class="big">🧊</span>No frozen sales.<br />Press <b>Freeze this sale</b> to park one.</div>`;
    return;
  }
  list.innerHTML = state.holds
    .map(
      (hold) => `
      <div class="picker-item hold-item" data-id="${esc(hold.id)}">
        <div class="hold-mark">🧊</div>
        <div>
          <div class="picker-name">${esc(hold.label || `${hold.count} item(s)`)}</div>
          <div class="inv-meta">Frozen ${esc(holdAt(hold.at))}</div>
        </div>
        <div class="hold-actions">
          <div class="picker-price">${peso(hold.total)}</div>
          <button type="button" class="btn btn-green btn-sm" data-act="take">Bring back</button>
          <button type="button" class="btn btn-danger btn-sm" data-act="drop">Delete</button>
        </div>
      </div>`
    )
    .join('');
}

function holdAt(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
        ' ' +
        d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

async function openHolds() {
  await refreshHolds();
  await renderHolds();
  openModal('modal-holds');
}

async function takeHold(id) {
  if (state.cart.length) {
    const ok = await confirmBox(
      'Replace the cart?',
      `You have ${cartCount()} item(s) in this sale. Bringing back the frozen sale will replace them.`,
      'Yes, replace it'
    );
    if (!ok) return;
  }

  let hold;
  try {
    hold = await window.api.takeHold(id);
  } catch (err) {
    beep('bad');
    flash(false);
    toast(String((err && err.message) || err), { error: true });
    return;
  }

  state.cart = hold.items.map((line) => ({
    id: line.id,
    name: line.name,
    price: Number(line.price) || 0,
    bundleQty: Number(line.bundleQty) || 0,
    bundlePrice: Number(line.bundlePrice) || 0,
    image: line.image || null,
    qty: Math.max(1, Number(line.qty) || 1),
  }));
  closeModal('modal-holds');
  showScreen('sell');
  renderCart();
  await refreshHolds();
  beep('done');
  flash(true);
  toast(`Brought back ${cartCount()} item(s).`);
}

async function dropHold(id) {
  const ok = await confirmBox('Delete this frozen sale?', 'It will be gone for good.', 'Yes, delete it');
  if (!ok) return;
  const allowed = await guardPin('PIN to delete a frozen sale', 'It will be gone for good.');
  if (!allowed) return;
  try {
    await window.api.deleteHold(id);
  } catch (err) {
    beep('bad');
    toast(String((err && err.message) || err), { error: true });
    return;
  }
  await refreshHolds();
  await renderHolds();
  toast('Frozen sale deleted.');
}

$('#freezeBtn').addEventListener('click', freezeCurrentSale);
$('#holdsBtn').addEventListener('click', openHolds);

$('#holdsList').addEventListener('click', (event) => {
  const button = event.target.closest('[data-act]');
  const row = event.target.closest('.hold-item');
  if (!button || !row) return;
  if (button.dataset.act === 'take') takeHold(row.dataset.id);
  if (button.dataset.act === 'drop') dropHold(row.dataset.id);
});

/* ------------------------------------------------------------------ scan */
function findLocalProduct(code) {
  const needle = String(code || '').trim();
  if (!needle) return null;
  return state.products.find((p) => String(p.barcode || '').trim() === needle) || null;
}

async function submitScan(raw) {
  const code = String(raw || '').trim();
  if (!code) return;
  $('#scanInput').value = '';

  // On the inventory screen a scan means "show me this item", not "sell it" —
  // the list changes instead of a line quietly landing in the cart.
  if (state.screen === 'inventory') {
    showScannedItem(code);
    return;
  }

  const product = findLocalProduct(code);
  if (product && product.hidden) {
    beep('bad');
    flash(false);
    toast(`${product.name} is hidden — press Show in Inventory if you want to sell it.`, {
      duration: 7000,
    });
    return focusScanner();
  }
  if (product) return addToCart(product);

  beep('bad');
  flash(false);
  const ok = await confirmBox(
    'Unknown barcode',
    `Barcode ${code} is not in your inventory yet. Add it as a new product now?`,
    'Yes, add it'
  );
  if (ok) openProductForm(null, code);
  else focusScanner();
}

$('#scanInput').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    submitScan(event.target.value);
  }
});

// Barcode scanners behave like a very fast keyboard: when nothing is being
// typed into a field, collect the burst of keystrokes and treat Enter as a scan.
let scanBuffer = '';
let lastKeyTime = 0;

document.addEventListener('keydown', (event) => {
  if (state.locked) return; // no scanning into an app that is not activated
  // A key held with Ctrl is a shortcut, never a scan: the letters that open the
  // tabs must not collect into a barcode waiting for Enter.
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const active = document.activeElement;
  const typing =
    active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
  if (typing) return;

  // While the payment screen is up, the keyboard belongs to the cash box.
  if (!$('#modal-pay').hidden) return;

  if (event.key === 'Enter') {
    if (scanBuffer.length >= 3) {
      const code = scanBuffer;
      scanBuffer = '';
      event.preventDefault();
      submitScan(code);
      return;
    }
    scanBuffer = '';
    return;
  }

  if (event.key.length === 1) {
    const now = Date.now();
    if (now - lastKeyTime > 150) scanBuffer = '';
    lastKeyTime = now;
    scanBuffer += event.key;
  } else {
    scanBuffer = '';
  }
});

/* ------------------------------------------------------------------ screens */
function showScreen(name) {
  state.screen = name;
  $$('.screen').forEach((screen) => screen.classList.toggle('active', screen.id === `screen-${name}`));
  $$('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.screen === name));
  if (name === 'inventory') renderInventory();
  if (name === 'history') refreshHistory();
  if (name === 'gcash') refreshGcash();
  // The counter is counted from the sales, utang and GCash, so the screen asks
  // the database again each time it is opened: a sale rung up a minute ago is
  // in the drawer already.
  if (name === 'load') loadLoads();
  if (name === 'money') loadMoney();
  if (name === 'credit') renderCredit();
  if (name === 'reports') {
    if (!$('#repFrom').value || !$('#repTo').value) setReportPreset('month');
    else renderReports();
  }
  focusScanner();
}

$$('.tab').forEach((tab) => tab.addEventListener('click', () => showScreen(tab.dataset.screen)));

// One key per tab, printed on it: Ctrl+S Sell, Ctrl+I Inventory, Ctrl+A Sales,
// Ctrl+R Reports, Ctrl+U Utang, Ctrl+G GCash, Ctrl+L Load, Ctrl+M Money. They
// work from anywhere in the app, so a screen is one keystroke away mid-sale. A
// dialog keeps the keyboard while it is open — its form still selects all with
// Ctrl+A — and a locked app takes no keys at all.
const screenKeys = {
  s: 'sell',
  i: 'inventory',
  a: 'history',
  g: 'gcash',
  u: 'credit',
  r: 'reports',
  l: 'load',
  m: 'money',
};

document.addEventListener('keydown', (event) => {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const name = screenKeys[String(event.key || '').toLowerCase()];
  if (!name) return;
  if (state.locked) return;
  if (topModal()) return;
  event.preventDefault();
  if (state.screen === name) return;
  // The field that had the caret is about to be hidden: let it go, so the keys
  // typed next cannot land in a box nobody can see.
  const active = document.activeElement;
  if (active && active.blur) active.blur();
  showScreen(name);
});

/* --------------------------------------------------------- item picker */
function openPicker() {
  $('#pickerSearch').value = '';
  renderPicker('');
  openModal('modal-picker');
  setTimeout(() => $('#pickerSearch').focus(), 30);
}

function renderPicker(query) {
  const q = String(query || '').trim().toLowerCase();
  const matches = state.products.filter(
    (p) =>
      !p.hidden && (!q || p.name.toLowerCase().includes(q) || String(p.barcode || '').includes(q))
  );
  const list = $('#pickerList');
  if (!matches.length) {
    const hiddenHit = state.products.find(
      (p) => p.hidden && (!q || p.name.toLowerCase().includes(q) || String(p.barcode || '').includes(q))
    );
    list.innerHTML = `<div class="empty-state">${
      hiddenHit
        ? `“${esc(hiddenHit.name)}” is hidden, so it cannot be sold.<br />Press <b>Hidden</b> in <b>Inventory</b> to bring it back.`
        : `No product matches “${esc(query)}”.<br />Add it in <b>Inventory</b> first.`
    }</div>`;
    return;
  }
  list.innerHTML = matches
    .slice(0, 60)
    .map((p) => {
      const pic = p.image
        ? `<img class="thumb" src="${esc(window.api.pictureUrl(p.image))}" alt="" />`
        : `<div class="thumb thumb-empty">🛒</div>`;
      return `
      <button type="button" class="picker-item" data-id="${esc(p.id)}">
        ${pic}
        <span class="picker-name">${esc(p.name)}${
          Number(p.favKey) ? ` <span class="fav-key">Ctrl+${Number(p.favKey)}</span>` : ''
        }<br /><span class="inv-meta">Stock: ${p.stock}</span></span>
        <span class="picker-price">${peso(p.price)}</span>
      </button>`;
    })
    .join('');
}

$('#findItemBtn').addEventListener('click', openPicker);
$('#pickerSearch').addEventListener('input', (event) => renderPicker(event.target.value));
$('#pickerList').addEventListener('click', (event) => {
  const button = event.target.closest('.picker-item');
  if (!button) return;
  pickProduct(button.dataset.id);
});

function pickProduct(id) {
  const product = state.products.find((p) => p.id === id);
  if (!product) return;
  closeModal('modal-picker');
  addToCart(product);
}

// The few things that sell all day, in the order of their keys. The dialog stays
// open while items are pressed so a whole tray can be rung up from one place,
// and each row says how many are in the cart already.
function favoriteProducts() {
  return state.products
    .filter((p) => Number(p.favKey) > 0 && !p.hidden)
    .sort((a, b) => Number(a.favKey) - Number(b.favKey));
}

function renderFavorites() {
  const list = $('#favList');
  const items = favoriteProducts();
  if (!items.length) {
    list.innerHTML = `<div class="empty-state"><span class="big">⭐</span>No favourite items yet.<br />Give an item a <b>Favourite key</b> in its product form — Inventory, then <b>✏️ Edit</b> — and it appears here.</div>`;
    return;
  }
  list.innerHTML = items
    .map((p) => {
      const pic = p.image
        ? `<img class="thumb" src="${esc(window.api.pictureUrl(p.image))}" alt="" />`
        : `<div class="thumb thumb-empty">🛒</div>`;
      const inCart = state.cart.find((line) => line.id === p.id);
      return `
      <button type="button" class="picker-item" data-id="${esc(p.id)}">
        ${pic}
        <span class="picker-name">${esc(p.name)} <span class="fav-key">Ctrl+${Number(p.favKey)}</span><br /><span class="inv-meta">Stock: ${p.stock}${
          inCart ? ` · In cart: ${inCart.qty}` : ''
        }</span></span>
        <span class="picker-price">${peso(p.price)}</span>
      </button>`;
    })
    .join('');
}

function openFavorites() {
  renderFavorites();
  openModal('modal-favorites');
}

$('#favBtn').addEventListener('click', openFavorites);

$('#favList').addEventListener('click', (event) => {
  const button = event.target.closest('.picker-item');
  if (!button) return;
  const product = state.products.find((p) => p.id === button.dataset.id);
  if (!product) return;
  addToCart(product);
  // The cart changed, so the counts move on without closing the dialog.
  renderFavorites();
});

/* Arrow keys move a highlight through the matches; nothing is added to the cart
   until Enter lands on the highlighted row, so a sale can be rung up without
   reaching for the mouse but a stray key press cannot ring up the wrong item. */
function movePickerHighlight(step) {
  const items = $$('#pickerList .picker-item');
  if (!items.length) return;
  const current = items.findIndex((item) => item.classList.contains('is-on'));
  const index = current === -1 ? (step > 0 ? 0 : -1) : current + step;
  if (index < 0) {
    items.forEach((item) => item.classList.remove('is-on'));
    return;
  }
  const next = items[Math.min(index, items.length - 1)];
  items.forEach((item) => item.classList.toggle('is-on', item === next));
  next.scrollIntoView({ block: 'nearest' });
}

$('#pickerSearch').addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    movePickerHighlight(event.key === 'ArrowDown' ? 1 : -1);
    return;
  }
  if (event.key !== 'Enter') return;
  const chosen = $('#pickerList').querySelector('.picker-item.is-on');
  if (!chosen) return;
  event.preventDefault();
  pickProduct(chosen.dataset.id);
});

/* -------------------------------------------------------------- inventory */
function stockFlagClass(product) {
  const low = product.lowStock != null ? product.lowStock : state.settings.lowStock;
  if (product.stock <= 0) return 'stock-out';
  if (product.stock <= low) return 'stock-low';
  return 'stock-ok';
}

function stockFlagText(product) {
  const cls = stockFlagClass(product);
  if (cls === 'stock-out') return 'Out of stock';
  if (cls === 'stock-low') return 'Running low';
  return 'In stock';
}

// The rows the Inventory screen is showing: a scan that landed here on its own,
// otherwise everything matching the search box, with hidden items kept out of
// the way unless the shopkeeper asked for them.
function inventoryItems() {
  const q = $('#invSearch').value.trim().toLowerCase();
  const hit = state.scanHit && state.products.some((p) => p.id === state.scanHit);
  const source = hit
    ? state.products.filter((p) => p.id === state.scanHit)
    : state.products.filter(
        (p) =>
          (q || state.showHidden || !p.hidden) &&
          (!q || p.name.toLowerCase().includes(q) || String(p.barcode || '').toLowerCase().includes(q))
      );
  return source.slice().sort((a, b) => a.name.localeCompare(b.name));
}

function renderInventory() {
  const q = $('#invSearch').value.trim().toLowerCase();
  const hiddenCount = state.products.filter((p) => p.hidden).length;
  if (!hiddenCount) state.showHidden = false;

  // Hidden items stay out of the list until the shopkeeper asks for them,
  // except while searching: looking for a name on purpose should find it.
  const chip = $('#invHiddenBtn');
  chip.hidden = hiddenCount === 0;
  $('#invHiddenCount').textContent = hiddenCount;
  $('#invHiddenLabel').textContent = state.showHidden ? 'Show hidden' : 'Hidden';

  // A barcode scanned into the box leaves the box empty but shows its item on
  // its own. Typing takes the list back over, and an item that has since been
  // deleted drops the special view instead of showing an empty screen.
  if (q) state.scanHit = null;
  const scanned = state.scanHit ? state.products.find((p) => p.id === state.scanHit) : null;
  if (state.scanHit && !scanned) state.scanHit = null;
  $('#invFound').hidden = !state.scanHit;
  if (scanned) $('#invFoundText').textContent = `Scanned: ${scanned.name}`;

  const items = inventoryItems();

  // What the list adds up to. The stock a product holds decides its worth, so
  // every total here is the item's price multiplied by how many are on the
  // shelf — the same figure you would get by selling the lot. An item with no
  // original price is left out of the cost and profit sums rather than counted
  // as pure profit, which is the rule the day's takings already use.
  const held = (p) => Math.max(0, Number(p.stock) || 0);
  const priceOf = (p) => Number(p.price) || 0;
  const costOf = (p) => Number(p.originalPrice) || 0;
  const costed = items.filter((p) => costOf(p) > 0);
  const worth = (rows, f) => rows.reduce((sum, p) => sum + f(p) * held(p), 0);
  $('#invSumCount').textContent = String(items.length);
  $('#invSumOrig').textContent = peso(worth(costed, costOf));
  $('#invSumPrice').textContent = peso(worth(items, priceOf));
  $('#invSumProfit').textContent = costed.length
    ? peso(worth(costed, (p) => priceOf(p) - costOf(p)))
    : '—';

  const list = $('#invList');
  if (!items.length) {
    list.innerHTML = `<div class="empty-state"><span class="big">📦</span>${
      q
        ? `No product matches “${esc(q)}”.`
        : hiddenCount
          ? 'Every item is hidden.'
          : 'Your inventory is empty.'
    }${
      q || !hiddenCount
        ? '<br />Press <b>Add product</b> to put the first item in.'
        : '<br />Press <b>Hidden</b> above to bring them back.'
    }</div>`;
    return;
  }

  list.innerHTML = items
    .map((p) => {
      const pic = p.image
        ? `<img class="thumb" src="${esc(window.api.pictureUrl(p.image))}" alt="" />`
        : `<div class="thumb thumb-empty">🛒</div>`;
      const flag = stockFlagClass(p);
      return `
      <div class="inv-row${p.hidden ? ' is-hidden' : ''}" data-id="${esc(p.id)}">
        ${pic}
        <div>
          <div class="inv-name">${esc(p.name)}${p.hidden ? '<span class="inv-badge">Hidden</span>' : ''}</div>
          <div class="inv-meta">${p.barcode ? 'Barcode: ' + esc(p.barcode) : 'No barcode'}</div>
        </div>
        <div class="inv-price">
          ${peso(p.price)}
          ${Number(p.favKey) ? `<div class="inv-orig"><span class="fav-key">Ctrl+${Number(p.favKey)}</span></div>` : ''}
          ${
            Number(p.originalPrice) > 0
              ? `<div class="inv-orig">Original ${peso(p.originalPrice)}</div>`
              : ''
          }
          ${
            Number(p.bundleQty) >= 2 && Number(p.bundlePrice) > 0
              ? `<div class="inv-orig">${Number(p.bundleQty)} for ${peso(p.bundlePrice)}</div>`
              : ''
          }
        </div>
        <div class="stock-box">
          <span class="stock-num">${p.stock}</span>
          <span class="stock-flag ${flag}">${stockFlagText(p)}</span>
        </div>
        <div class="inv-actions">
          <button type="button" class="btn btn-sm btn-ghost" data-act="addqty" title="Type how many are being added">＋ Add quantity</button>
          <button type="button" class="btn btn-sm btn-ghost" data-act="report" title="See every quantity added and when">📋 Report</button>
          <button type="button" class="btn btn-sm btn-ghost" data-act="edit">✏️ Edit</button>
          <button type="button" class="btn btn-sm btn-ghost" data-act="hide">${
            p.hidden ? '👁 Show' : '🙈 Hide'
          }</button>
          <button type="button" class="btn btn-sm btn-ghost btn-danger" data-act="delete" aria-label="Delete ${
            esc(p.name)
          }">🗑</button>
        </div>
      </div>`;
    })
    .join('');
}

$('#invSearch').addEventListener('input', renderInventory);

// The price list: the rows on the Inventory screen, printed as one sheet the
// shop can pin up by the till. Only the name, what the item was bought for and
// what it sells for, so the sheet stays readable at a glance.
function priceListHtml(items, storeName, note) {
  const generated = new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
  const dash = '<span class="dash">—</span>';
  const rows = items
    .map(
      (p, index) => `
      <tr>
        <td class="rank">${index + 1}</td>
        <td>${esc(p.name)}</td>
        <td class="num">${Number(p.originalPrice) > 0 ? peso(p.originalPrice) : dash}</td>
        <td class="num">${peso(p.price)}</td>
      </tr>`
    )
    .join('');
  const missing = items.length - items.filter((p) => Number(p.originalPrice) > 0).length;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(storeName)} price list</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px 22px;
    font-family: "Segoe UI", system-ui, Arial, sans-serif;
    font-size: 10pt;
    line-height: 1.45;
    color: #14211f;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  h1 { margin: 0; font-family: Georgia, "Times New Roman", serif; font-weight: 400; }
  .masthead { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; }
  .shop-name { font-size: 22pt; line-height: 1.05; letter-spacing: -0.015em; }
  .shop-line { margin: 4px 0 0; font-size: 10.5pt; color: #4a5c58; }
  .made { margin: 0; font-size: 8.5pt; line-height: 1.5; color: #6b7b78; text-align: right; white-space: nowrap; }

  table { width: 100%; margin-top: 16px; border-collapse: collapse; }
  thead th {
    padding: 4px 6px;
    font-size: 8.5pt;
    font-weight: 600;
    color: #4a5c58;
    text-align: left;
    border-bottom: 1.2px solid #0c2b29;
  }
  tbody td { padding: 5px 6px; border-bottom: 1px solid #e6eceb; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; width: 26%; }
  th.rank, td.rank { width: 24px; text-align: right; color: #93a29f; font-variant-numeric: tabular-nums; }
  tr { break-inside: avoid; }
  thead { display: table-header-group; }
  .dash { color: #a9b6b3; }

  .foot { margin: 18px 0 0; padding-top: 8px; border-top: 1px solid #c3d1ce; font-size: 8pt; color: #6b7b78; }
</style>
</head>
<body>
  <header class="masthead">
    <div>
      <h1 class="shop-name">${esc(storeName)}</h1>
      <p class="shop-line">Price list${note ? ' — ' + esc(note) : ''}</p>
    </div>
    <p class="made">Made ${esc(generated)}<br />${items.length} ${items.length === 1 ? 'item' : 'items'}</p>
  </header>

  <table>
    <thead>
      <tr>
        <th class="rank">#</th>
        <th>Item</th>
        <th class="num">Original price</th>
        <th class="num">Price</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <p class="foot">All prices in Philippine pesos.${
    missing ? ` ${missing} of these items ${missing === 1 ? 'has' : 'have'} no original price on file.` : ''
  }</p>
</body>
</html>`;
}

// The PDF is made in the main process from this same document, so the file
// always matches the list on screen.
$('#invPdfBtn').addEventListener('click', async () => {
  const items = inventoryItems();
  if (!items.length) {
    toast('There are no items to put in the price list.');
    return;
  }
  const search = $('#invSearch').value.trim();
  const note = search ? `matching “${search}”` : state.scanHit ? 'the scanned item' : '';
  const button = $('#invPdfBtn');
  button.disabled = true;
  try {
    const html = priceListHtml(items, state.settings.storeName, note);
    const result = await window.api.saveReportPdf(
      html,
      `${state.settings.storeName} price list ${localIsoDate(new Date())}`
    );
    if (result && result.canceled) return;
    beep('done');
    toast(`PDF saved: ${result.file}`, { duration: 10000 });
  } catch (err) {
    beep('bad');
    toast(errText(err), { error: true, duration: 7000 });
  } finally {
    button.disabled = false;
  }
});

// The "Scanned: …" bar is the way back to the full list after a scan.
$('#invFoundClear').addEventListener('click', () => {
  state.scanHit = null;
  $('#invSearch').value = '';
  renderInventory();
  $('#invSearch').focus();
});

// A scanner types into whatever field has focus, so a barcode can land in this
// box — and the digits it leaves behind would stick to the next scan. Enter
// means "that was a scan": empty the box, bring the whole list back and say
// which item the code belongs to. Words ending in a few digits are left alone,
// so searching for a name still works normally.
// A scanner may send a UPC-A as 12 digits while the catalogue stored it as
// EAN-13 (or the other way round), and a code can arrive with spaces in it.
// Ignoring separators and leading zeros lets either form find the item.
function barcodeDigits(value) {
  return String(value == null ? '' : value)
    .replace(/[\s-]/g, '')
    .replace(/^0+/, '');
}

function matchBarcode(raw) {
  const plain = String(raw || '').replace(/[\s-]/g, '');
  const wanted = barcodeDigits(plain);
  if (wanted) {
    const byCode = state.products.find((p) => barcodeDigits(p.barcode) === wanted);
    if (byCode) return byCode;
  }
  if (!plain) return null;
  // a few items are stored with the code as their name
  return state.products.find((p) => String(p.name || '').includes(plain)) || null;
}

// One place decides what a barcode scanned on the Inventory screen means:
// show that item. The box is emptied for the next scan, the item appears on
// its own, and a bar above the list offers the way back to everything else.
function showScannedItem(raw) {
  const code = String(raw || '').replace(/[\s-]/g, '');
  const hit = matchBarcode(code);
  const box = $('#invSearch');
  box.value = '';
  if (hit) {
    state.scanHit = hit.id;
    renderInventory();
    beep('ok');
    toast(`Found in inventory: ${hit.name}`);
  } else {
    state.scanHit = null;
    renderInventory();
    beep('bad');
    toast(`No product in your inventory has barcode ${code}.`, { error: true, duration: 7000 });
  }
  box.focus();
}

$('#invSearch').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  const raw = event.target.value;
  const typed = raw.match(/(\d{6,})\s*$/);
  const code = typed ? typed[1] : matchBarcode(raw) ? raw.trim() : '';
  if (!code) return;

  event.preventDefault();
  showScannedItem(code);
});
$('#invHiddenBtn').addEventListener('click', () => {
  state.showHidden = !state.showHidden;
  renderInventory();
});
$('#addProductBtn').addEventListener('click', () => openProductForm());

$('#invList').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-act]');
  if (!button) return;
  const row = button.closest('.inv-row');
  const product = state.products.find((p) => p.id === row.dataset.id);
  if (!product) return;

  if (button.dataset.act === 'edit') return openProductForm(product);
  if (button.dataset.act === 'addqty') return openStockAdd(product);
  if (button.dataset.act === 'report') return openStockReport(product);

  if (button.dataset.act === 'hide') {
    const hidden = !product.hidden;
    const saved = await window.api.saveProduct({ ...product, hidden });
    const index = state.products.findIndex((p) => p.id === saved.id);
    if (index >= 0) state.products[index] = saved;
    renderInventory();
    toast(
      hidden
        ? `${saved.name} is hidden — it will not appear when you sell.`
        : `${saved.name} is back in the list.`
    );
    return;
  }

  if (button.dataset.act === 'delete') {
    const ok = await confirmBox(
      'Delete this item?',
      `${product.name} will be removed from your inventory. Past sales keep their own copy of the sale, but this cannot be undone.`,
      'Yes, delete'
    );
    if (!ok) return;
    const allowed = await guardPin(
      'PIN to delete an item',
      `${product.name} will be removed from your inventory.`
    );
    if (!allowed) return;
    await window.api.deleteProduct(product.id);
    state.products = state.products.filter((p) => p.id !== product.id);
    renderInventory();
    toast(`Deleted: ${product.name}`);
    focusScanner();
    return;
  }

});

/* ------------------------------------------------- add quantity and report */
// Stock goes back on the shelf in one place only: the database adds the amount
// and records it together, then hands back the product with its new figure.
async function addQuantity(product, qty) {
  const saved = await window.api.addStock(product.id, qty);
  const index = state.products.findIndex((p) => p.id === saved.id);
  if (index >= 0) state.products[index] = saved;
  renderInventory();
  toast(`${saved.name}: added ${qty} — stock is now ${saved.stock}`);
  return saved;
}

let stockAddId = null;

// The product name and the arithmetic, so the quantity box can be filled in
// with confidence instead of counting on fingers.
function stockAddHint() {
  const product = state.products.find((p) => p.id === stockAddId);
  if (!product) return;
  const typed = Math.round(Number($('#stockAddQty').value));
  const adding = typed >= 1 ? typed : 0;
  $('#stockAddNow').textContent = `In stock now: ${product.stock}${
    adding ? ` — after adding: ${product.stock + adding}` : ''
  }`;
}

function openStockAdd(product) {
  stockAddId = product.id;
  // The picture is the quickest way to be sure the row being restocked is the
  // right one — two brands of the same size can look identical by name alone.
  const pic = $('#stockAddPic');
  const empty = $('#stockAddPicEmpty');
  if (product.image) {
    pic.src = window.api.pictureUrl(product.image);
    pic.hidden = false;
    empty.hidden = true;
  } else {
    pic.removeAttribute('src');
    pic.hidden = true;
    empty.hidden = false;
  }
  $('#stockAddProduct').textContent = product.name;
  $('#stockAddQty').value = '';
  stockAddHint();
  openModal('modal-stock-add');
  $('#stockAddQty').focus();
}

$('#stockAddQty').addEventListener('input', stockAddHint);

$('#stockAddForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const product = state.products.find((p) => p.id === stockAddId);
  if (!product) return;
  const qty = Math.round(Number($('#stockAddQty').value));
  if (!(qty >= 1)) {
    beep('bad');
    toast('Type how many you are adding — 1 or more.', { error: true });
    $('#stockAddQty').focus();
    return;
  }
  try {
    await addQuantity(product, qty);
    closeModal('modal-stock-add');
    beep('done');
  } catch (err) {
    beep('bad');
    toast(errText(err), { error: true, duration: 7000 });
  }
});

function restockWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
}

// When and how many were added to one product, newest first.
async function openStockReport(product) {
  const list = $('#stockReportList');
  const sum = $('#stockReportSum');
  $('#stockReportProduct').textContent = product.name;
  sum.textContent = '';
  list.innerHTML = '<div class="empty-state">Loading…</div>';
  openModal('modal-stock-report');
  try {
    const rows = await window.api.stockHistory(product.id);
    if (!rows.length) {
      sum.innerHTML = `<span>In stock now: <b>${product.stock}</b></span>`;
      list.innerHTML = `<div class="empty-state"><span class="big">📦</span>No quantity has been added to ${esc(
        product.name
      )} yet.<br />Press <b>＋ Add quantity</b> when a delivery arrives.</div>`;
      return;
    }
    const total = rows.reduce((n, row) => n + (Number(row.qty) || 0), 0);
    sum.innerHTML = `<span><b>${total}</b> added in ${rows.length} ${
      rows.length === 1 ? 'entry' : 'entries'
    }</span><span>In stock now: <b>${product.stock}</b></span>`;
    list.innerHTML = rows
      .map(
        (row) => `
      <div class="stock-report-row">
        <span class="stock-report-when">${esc(restockWhen(row.at))}</span>
        <span class="stock-report-qty">+${Number(row.qty) || 0}</span>
      </div>`
      )
      .join('');
  } catch (err) {
    list.innerHTML = '';
    beep('bad');
    toast(errText(err), { error: true, duration: 7000 });
  }
}

/* ----------------------------------------------------------- product form */
function setPreview(filename) {
  const img = $('#pPreview');
  const empty = $('#pPreviewEmpty');
  if (filename) {
    img.src = window.api.pictureUrl(filename);
    img.hidden = false;
    empty.hidden = true;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    empty.hidden = false;
  }
}

// Proper case for a product name: the first letter of every word is
// capitalised and nothing else is touched, so brand spellings written in caps
// or with hyphens ("Coca-Cola", "3IN1") come through exactly as typed.
function properCaseName(text) {
  return String(text || '').replace(/(^|[\s(\[{,-])([a-z])/g, (match, before, letter) => before + letter.toUpperCase());
}

function openProductForm(product, scanBarcode) {
  // A new product starts on the barcode box, because that is the usual first
  // move: scan it, and the lookup fills in the name, the price and the picture.
  if (!product) {
    resetProductForm();
    $('#pBarcode').value = scanBarcode || '';
    openModal('modal-product');
    setTimeout(() => $('#pBarcode').focus(), 30);
    if (scanBarcode) setTimeout(autoLookupBarcode, 60);
    return;
  }

  state.editingId = product ? product.id : null;
  state.editingImage = product && product.image ? product.image : null;
  $('#productTitle').textContent = product ? `Edit: ${product.name}` : 'Add a product';
  $('#pName').value = product ? product.name : '';
  lastProductName = $('#pName').value;
  $('#pBarcode').value = product && product.barcode ? product.barcode : scanBarcode || '';
  lookupStatus('');
  // With the bundle switch on, the two price boxes describe the whole set, so
  // they are shown the way they were typed rather than as per-item figures.
  const bundleOn = !!(product && product.bundleQty >= 2 && product.bundlePrice > 0);
  $('#pPrice').value = !product ? '' : bundleOn ? product.bundlePrice : product.price;
  $('#pOriginal').value = !product || !product.originalPrice
    ? ''
    : bundleOn
      ? Math.round(product.originalPrice * product.bundleQty * 100) / 100
      : product.originalPrice;
  $('#pBundleOn').checked = bundleOn;
  $('#pBundleQty').value = bundleOn ? product.bundleQty : '';
  updateBundleForm();
  $('#pStock').value = product ? product.stock : '';
  $('#pLow').value = product && product.lowStock != null ? product.lowStock : state.settings.lowStock;
  $('#pFavKey').value = String(product && product.favKey ? product.favKey : 0);
  $('#deleteProductBtn').hidden = !product;
  $('#picUrl').value = '';
  $('#picQuery').value = product && product.name ? product.name : $('#pName').value;
  $('#picResults').hidden = true;
  $('#picResults').innerHTML = '';
  $('#picStatus').hidden = true;
  setPreview(state.editingImage);
  openModal('modal-product');
  setTimeout(() => $('#pName').focus(), 30);
}

// A blank form, ready for the next item. Everything that belonged to the
// product just saved — including its picture — is dropped, and the caret is
// put back on the barcode by whoever calls this.
function resetProductForm() {
  state.editingId = null;
  state.editingImage = null;
  lastProductName = '';
  lastLookupCode = '';
  $('#productTitle').textContent = 'Add a product';
  $('#pName').value = '';
  $('#pBarcode').value = '';
  lookupStatus('');
  $('#pPrice').value = '';
  $('#pOriginal').value = '';
  $('#pBundleOn').checked = false;
  $('#pBundleQty').value = '';
  updateBundleForm();
  $('#pStock').value = '';
  $('#pLow').value = state.settings.lowStock == null ? '' : state.settings.lowStock;
  $('#pFavKey').value = '0';
  $('#deleteProductBtn').hidden = true;
  $('#picUrl').value = '';
  $('#picQuery').value = '';
  $('#picResults').hidden = true;
  $('#picResults').innerHTML = '';
  $('#picStatus').hidden = true;
  setPreview(null);
}

// Show the proper case the moment the name field is left, so what is stored
// is what was seen.
$('#pName').addEventListener('blur', () => {
  const fixed = properCaseName($('#pName').value);
  if (fixed !== $('#pName').value) $('#pName').value = fixed;
});

// The form only ever shows two prices. Turning the bundle switch on relabels
// them as prices for the whole set and reveals how many go in one.
function updateBundleForm() {
  const on = $('#pBundleOn').checked;
  $('#bundleFields').hidden = !on;
  $('#pPriceLabel').textContent = on ? 'Bundle price (₱)' : 'Price (₱)';
  $('#pOriginalLabel').textContent = on ? 'Original bundle price (₱)' : 'Original price (₱)';
  $('#pPriceHint').textContent = on
    ? 'What the customer pays for the whole bundle'
    : 'What the customer pays';
  $('#pOrigHint').textContent = on
    ? 'What you paid for the whole bundle — your profit comes from this'
    : 'What you paid — your profit is worked out from this';
}

$('#pBundleOn').addEventListener('change', updateBundleForm);

$('#productForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#pName').value = properCaseName($('#pName').value); // Enter can skip blur
  const bundleOn = $('#pBundleOn').checked;
  const bundleQty = bundleOn ? Math.round(Number($('#pBundleQty').value) || 0) : 0;
  if (bundleOn && bundleQty < 2) {
    toast('A bundle needs at least 2 items — for example 3 for ₱5.', { error: true, duration: 6000 });
    $('#pBundleQty').focus();
    return;
  }
  // Both typed prices are for the whole bundle, so they are divided down to the
  // per-item figures the cart, the receipt and the profit all work with.
  const perItem = (amount) =>
    bundleOn ? Math.round((Number(amount) || 0) / bundleQty * 10000) / 10000 : amount;
  const payload = {
    id: state.editingId,
    name: $('#pName').value,
    barcode: $('#pBarcode').value,
    price: perItem($('#pPrice').value),
    originalPrice: perItem($('#pOriginal').value),
    bundleQty: bundleOn ? bundleQty : 0,
    bundlePrice: bundleOn ? Number($('#pPrice').value) || 0 : 0,
    stock: $('#pStock').value || 0,
    lowStock: $('#pLow').value,
    favKey: Number($('#pFavKey').value) || 0,
    image: state.editingImage,
  };
  try {
    const saved = await window.api.saveProduct(payload);
    const index = state.products.findIndex((p) => p.id === saved.id);
    if (index >= 0) state.products[index] = saved;
    else state.products.push(saved);
    // Saving a key takes it off whichever item held it, here in memory as well
    // as in the database.
    if (saved.favKey) {
      state.products.forEach((p) => {
        if (p.id !== saved.id && Number(p.favKey) === Number(saved.favKey)) p.favKey = 0;
      });
    }
    const wasNew = !state.editingId;
    renderInventory();
    renderCart();
    toast(`Saved: ${saved.name}`, { action: 'Add one to the cart', onAction: () => addToCart(saved) });
    if (wasNew) {
      // Stock usually arrives in a run of items, so the form stays open and is
      // left blank with the barcode box ready for the next scan.
      resetProductForm();
      $('#pBarcode').focus();
    } else {
      closeModal('modal-product');
      focusScanner();
    }
  } catch (err) {
    toast(err.message || 'Could not save the product.', { error: true, duration: 7000 });
  }
});

$('#deleteProductBtn').addEventListener('click', async () => {
  const product = state.products.find((p) => p.id === state.editingId);
  if (!product) return;
  const ok = await confirmBox('Delete this product?', `${product.name} will be removed from your inventory.`, 'Yes, delete');
  if (!ok) return;
  await window.api.deleteProduct(product.id);
  state.products = state.products.filter((p) => p.id !== product.id);
  closeModal('modal-product');
  renderInventory();
  toast(`Deleted: ${product.name}`);
  focusScanner();
});

/* ------------------------------------------------------- product pictures */
// Typing the name fills the internet search box, unless the shopkeeper has
// already written their own search words.
let lastProductName = '';
// The barcode already looked up, so a scan is never sent to the internet twice.
let lastLookupCode = '';

function lookupStatus(message, kind) {
  const el = $('#lookupStatus');
  if (!message) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.textContent = message;
  el.classList.toggle('is-error', kind === 'error');
  el.classList.toggle('is-ok', kind === 'ok');
}

function composeName(found) {
  const name = found.name;
  const parts = [];
  if (found.brand && !name.toLowerCase().includes(found.brand.toLowerCase())) parts.push(found.brand);
  if (found.size) parts.push(found.size);
  return parts.length ? `${name} (${parts.join(' ')})` : name;
}

function errText(err) {
  const raw = String((err && err.message) || err || 'Something went wrong.');
  // Electron prefixes errors thrown by the main process with this boilerplate.
  const clean = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
  const text = clean || 'Something went wrong.';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// The SRP line is appended to whatever the lookup is already saying, and the
// colour already on screen (a picture problem, say) is kept.
function appendLookupStatus(text) {
  const el = $('#lookupStatus');
  const keepError = el.classList.contains('is-error');
  const prefix = el.hidden ? '' : `${el.textContent.trim()} `;
  lookupStatus(`${prefix}${text}`, keepError ? 'error' : 'ok');
}

// What the internet knows about the price. A price already typed in the field
// is never touched — the shopkeeper's own figure always wins.
function applySrp(found) {
  const input = $('#pPrice');
  if (found.pesoPrice) {
    if (input.value) return '';
    input.value = String(found.pesoPrice);
    return `SRP from the internet: ${peso(found.pesoPrice)} — check it before you save.`;
  }
  if (input.value) return '';
  if (found.price) {
    return `The internet only has ${found.priceCurrency || 'USD'} ${Number(found.price).toFixed(2)} for this item — type the SRP in pesos.`;
  }
  return 'No price on the internet for this item — type the SRP.';
}

async function lookupOnline(rawCode) {
  const code = String(rawCode || '').replace(/[\s-]/g, '');
  if (!/^\d{6,14}$/.test(code)) {
    lookupStatus('A barcode is made of numbers — scan or type it first.', 'error');
    return false;
  }

  lookupStatus(`Looking up ${code} on the internet… this can take a moment.`);
  try {
    const found = await window.api.lookupBarcode(code);
    if (!found) {
      lookupStatus('That barcode is not online. Please type the product name yourself.', 'error');
      return false;
    }

    const name = composeName(found);
    const nameWasEmpty = !$('#pName').value.trim();
    if (nameWasEmpty) {
      $('#pName').value = name;
      $('#pName').dispatchEvent(new Event('input', { bubbles: true }));
    }
    const headline = nameWasEmpty ? `Found: ${name}` : `Online name: ${name} (yours was kept)`;
    lookupStatus(headline, 'ok');

    if (!state.editingImage && (found.image || (found.images && found.images.length))) {
      lookupStatus(`${headline} — downloading the picture…`, 'ok');
      try {
        const file = await window.api.downloadPicture(found.images && found.images.length ? found.images : [found.image]);
        state.editingImage = file;
        setPreview(file);
        lookupStatus(`${headline} — picture saved.`, 'ok');
        beep('ok');
      } catch (err) {
        // Direct download failed. Say why, then search the internet for a
        // picture instead so the shopkeeper only has to tap one.
        const reason = errText(err);
        lookupStatus(`${headline} — the picture could not be downloaded (${reason}).`, 'error');
        $('#picQuery').value = name;
        const foundAny = await runPictureSearch(name);
        if (foundAny) {
          lookupStatus(`${headline} — the picture could not be downloaded (${reason}). Tap one of the pictures below instead.`, 'error');
        }
      }
    }
    const priceLine = applySrp(found);
    if (priceLine) appendLookupStatus(priceLine);
    return true;
  } catch (err) {
    lookupStatus('Could not reach the internet. Type the product name yourself.', 'error');
    return false;
  }
}

$('#lookupBtn').addEventListener('click', () => lookupOnline($('#pBarcode').value));

// A barcode already on file must not become a second copy of the same product,
// so the saved item is offered instead. Opening it puts the form into edit mode
// with that item's details filled in.
async function offerExistingProduct(product, code) {
  const open = await confirmBox(
    'That item is already saved',
    `${product.name} already uses barcode ${code}. Do you want to open it and update the details instead?`,
    'Yes, open it'
  );
  if (open) {
    lastLookupCode = code; // the item is known, so the internet is not asked again
    beep('ok');
    openProductForm(product);
    return true;
  }
  $('#pBarcode').value = '';
  lastLookupCode = '';
  $('#pBarcode').focus();
  return true;
}

// A scanner ends the code with Enter. Inside this form that would submit it, so
// the Enter starts the online lookup instead and the caret moves on to the name
// so the shopkeeper can check what came back.
async function autoLookupBarcode() {
  const code = String($('#pBarcode').value || '').trim();
  if (!code || code === lastLookupCode) return false;
  // While a new item is being added, a code already on file belongs to a saved
  // product — offer that product rather than adding a duplicate.
  const existing = state.editingId ? null : findLocalProduct(code);
  if (existing) return offerExistingProduct(existing, code);
  if (!/^\d{6,14}$/.test(code.replace(/[\s-]/g, ''))) return false;
  lastLookupCode = code;
  lookupOnline(code);
  return true;
}

// A code that arrived by scan goes into the barcode box and is looked up, and
// the caret moves on to the name so the shopkeeper can check what came back.
async function useScannedBarcode(code) {
  const clean = String(code || '').trim();
  $('#pBarcode').value = clean;
  const handled = await autoLookupBarcode();
  // A prompt may have emptied the box and taken the caret itself.
  if (handled && $('#pBarcode').value.trim() === clean) $('#pName').focus();
}

$('#pBarcode').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  useScannedBarcode($('#pBarcode').value);
});

// A scan can arrive while the caret sits on the name, a price or the stock box.
// A scanner types far faster than a person, so a run of digits with almost no
// gap between the keys is taken out of whatever field had the caret, put into
// the barcode box and looked up — the other field is left as it was.
let scanBurst = '';
let scanBurstAt = 0;
let scanBurstField = null;
let scanBurstWas = '';

document.addEventListener(
  'keydown',
  (event) => {
    if (state.locked || $('#modal-product').hidden) return;
    const field = document.activeElement;
    if (!field || field.id === 'pBarcode') return; // the barcode box owns its own scans
    if (!field.closest || !field.closest('#modal-product')) return;

    if (event.key === 'Enter') {
      if (scanBurst.length >= 6) {
        const code = scanBurst;
        const typedInto = scanBurstField;
        const was = scanBurstWas;
        scanBurst = '';
        event.preventDefault();
        event.stopPropagation();
        if (typedInto) typedInto.value = was; // undo the digits that leaked in
        useScannedBarcode(code);
        return;
      }
      scanBurst = '';
      return;
    }

    // Barcodes are digits, and a held-down key is not a scan.
    if (!/^\d$/.test(event.key) || event.repeat) {
      scanBurst = '';
      return;
    }

    const now = Date.now();
    if (scanBurst && now - scanBurstAt <= 45) {
      // The second fast digit proves a machine is typing: drop the first one
      // out of the field it landed in and keep the rest of the code here.
      if (scanBurst.length === 1 && scanBurstField) scanBurstField.value = scanBurstWas;
      scanBurst += event.key;
      scanBurstAt = now;
      event.preventDefault();
      return;
    }

    scanBurst = event.key;
    scanBurstAt = now;
    // Only a text box can hold leaked digits; a focused button cannot.
    scanBurstField = field.tagName === 'INPUT' || field.tagName === 'TEXTAREA' ? field : null;
    scanBurstWas = scanBurstField ? scanBurstField.value : '';
  },
  true
);

// Tabbing out of the box after a code was typed or pasted looks it up too.
$('#pBarcode').addEventListener('change', () => autoLookupBarcode());

$('#pName').addEventListener('input', () => {
  const box = $('#picQuery');
  const name = $('#pName').value;
  if (!box.value.trim() || box.value === lastProductName) box.value = name;
  lastProductName = name;
});

function picStatus(message, kind) {
  const el = $('#picStatus');
  if (!message) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.textContent = message;
  el.classList.toggle('is-error', kind === 'error');
  el.classList.toggle('is-ok', kind === 'ok');
}

async function runPictureSearch(rawQuery) {
  const query = String(rawQuery || '').trim();
  if (!query) {
    toast('Type a few words to search for.', { error: true });
    $('#picQuery').focus();
    return false;
  }
  picStatus('Searching the internet…');
  $('#picResults').hidden = true;
  try {
    const results = await window.api.searchPictures(query);
    const box = $('#picResults');
    box.innerHTML = results
      .map((r, i) =>
        r.thumbData
          ? `<button type="button" data-i="${i}" title="${esc(r.title)}"><img src="${r.thumbData}" alt="${esc(r.title)}" /></button>`
          : `<button type="button" data-i="${i}" title="${esc(r.title)}"><span class="no-thumb">🖼<br />${esc(r.title).slice(0, 40)}</span></button>`
      )
      .join('');
    box.hidden = false;
    box._results = results;
    picStatus(`Found ${results.length} pictures — tap the one you like.`, 'ok');
    return true;
  } catch (err) {
    picStatus(errText(err), 'error');
    return false;
  }
}

$('#picSearchBtn').addEventListener('click', () => {
  runPictureSearch($('#picQuery').value);
});

$('#picResults').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-i]');
  if (!button) return;
  const results = $('#picResults')._results || [];
  const chosen = results[Number(button.dataset.i)];
  if (!chosen) return;
  picStatus('Downloading that picture…');
  try {
    const filename = await window.api.downloadPicture(chosen.url);
    state.editingImage = filename;
    setPreview(filename);
    $('#picResults').hidden = true;
    picStatus('Picture saved.', 'ok');
    beep('ok');
  } catch (err) {
    picStatus(errText(err), 'error');
  }
});

$('#picUrlBtn').addEventListener('click', async () => {
  const url = $('#picUrl').value.trim();
  if (!url) {
    toast('Paste a picture link first.', { error: true });
    return;
  }
  picStatus('Downloading the picture…');
  try {
    const filename = await window.api.downloadPicture(url);
    state.editingImage = filename;
    setPreview(filename);
    picStatus('Picture saved.', 'ok');
    beep('ok');
  } catch (err) {
    picStatus(errText(err), 'error');
  }
});

$('#picFileBtn').addEventListener('click', async () => {
  try {
    const filename = await window.api.choosePicture();
    if (!filename) return;
    state.editingImage = filename;
    setPreview(filename);
    picStatus('Picture added.', 'ok');
    beep('ok');
  } catch (err) {
    picStatus(errText(err), 'error');
  }
});

$('#picClearBtn').addEventListener('click', () => {
  state.editingImage = null;
  setPreview(null);
  picStatus('Picture removed.', 'ok');
});

/* -------------------------------------------------------------- payment */
function cashValue() {
  return Number(state.cash || '0');
}

function renderPayment() {
  const total = cartTotal();
  const cash = cashValue();
  const change = cash - total;
  $('#cashDisplay').textContent = peso(cash);
  $('#changeAmount').textContent = change >= 0 ? peso(change) : '—';
  $('#changeNote').textContent =
    cash === 0
      ? 'Enter the cash received'
      : change < 0
        ? `Still short by ${peso(Math.abs(change))}`
        : change === 0
          ? 'Exact amount — nothing to give back'
          : 'Hand this back to the customer';
  $('#finishBtn').disabled = !(cash >= total && total > 0);
  renderPayPreview();
}

// Completing a sale opens the cash box already filled in with the exact total,
// because that is how most customers pay. Pressing F1 again (or Enter) takes the
// money and books the sale; the first digit typed replaces the filled-in amount
// with what the customer really handed over.
function openPayment() {
  if (!state.cart.length) return;
  state.cash = String(cartTotal());
  state.cashTyped = false;
  $('#payTotal').textContent = peso(cartTotal());
  renderPayment();
  openModal('modal-pay');
  // The cash box takes the cursor straight away, so the amount can be typed.
  setTimeout(() => $('#cashDisplay').focus(), 30);
}

$('#completeSaleBtn').addEventListener('click', openPayment);

$('#quickRow').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-quick]');
  if (!button) return;
  state.cash = button.dataset.quick === 'exact' ? String(cartTotal()) : button.dataset.quick;
  state.cashTyped = true;
  renderPayment();
  beep('ok');
});

// Tapping the keypad and typing on the number row feed the same amount: digits
// are appended, and one backspace takes the last one off again.
function pressCashKey(key) {
  // The amount starts out as the exact total. The first key says the customer
  // handed over something else, so the box starts again from empty.
  if (!state.cashTyped) {
    state.cash = '';
    state.cashTyped = true;
  }
  if (key === 'back') state.cash = state.cash.slice(0, -1);
  else if (state.cash.length < 9) state.cash = (state.cash + key).replace(/^0+(?=\d)/, '');
  renderPayment();
}

$('#keypad').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-key]');
  if (!button) return;
  pressCashKey(button.dataset.key);
});

// The cash box holds the focus while payment is open, so the number row types
// the amount and Enter takes the money — no mouse, no tapping.
document.addEventListener('keydown', (event) => {
  if (topModal() !== $('#modal-pay')) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;

  if (/^\d$/.test(event.key)) pressCashKey(event.key);
  else if (event.key === 'Backspace') pressCashKey('back');
  else if (event.key === 'Enter') {
    event.preventDefault();
    finishSale();
    return;
  } else return;

  event.preventDefault();
});

// One basket is booked once: both buttons stay off while the save is in flight,
// so a double tap (or F1 pressed twice) cannot ring the same sale twice.
let finishingSale = false;

async function bookSale(paid, options = {}) {
  const total = cartTotal();
  const onCredit = !!options.credit;
  const customer = onCredit ? String(options.customer || '').trim() : '';
  if (finishingSale || !state.cart.length || !(total > 0)) return;
  if (onCredit ? customer.length < 2 : !(paid >= total)) return;
  finishingSale = true;
  $('#finishBtn').disabled = true;
  $('#completeSaleBtn').disabled = true;
  $('#utangSubmitBtn').disabled = true;

  try {
    const sale = await window.api.createSale({
      items: state.cart.map((line) => ({ id: line.id, qty: line.qty })),
      // A charged sale keeps whatever was handed over as a part payment; the
      // rest is written onto the customer's utang.
      paid: onCredit ? Math.min(paid, total) : paid,
      credit: onCredit,
      customer,
    });
    state.sales.unshift(sale);
    const byId = new Map(state.products.map((p) => [p.id, p]));
    sale.items.forEach((line) => {
      const product = byId.get(line.id);
      if (product) product.stock = Math.max(0, product.stock - line.qty);
    });
    state.cart = [];
    renderCart();
    closeModal('modal-pay');
    closeModal('modal-utang');
    // Nothing waits behind the pay screen any more: the sale is booked and the
    // counter is free at once, with the change said one last time. The scanner
    // takes the cursor back so the next barcode can be scanned straight away.
    focusScanner();
    if (!onCredit) {
      toast(sale.change > 0 ? `Sale complete — give back ${peso(sale.change)}.` : 'Sale complete.');
    }
    updateToday();
    if (onCredit) {
      await loadCredit();
      toast(
        sale.owed > 0
          ? `Charged to ${customer}: ${peso(sale.owed)} to pay`
          : `${customer} paid it all — nothing was added to the utang list.`,
        { duration: 8000 }
      );
    }
    beep('done');
    flash(true);
  } catch (err) {
    toast(err.message || 'The sale could not be saved.', { error: true, duration: 7000 });
  } finally {
    finishingSale = false;
    renderCart();
    renderPayment();
    $('#utangSubmitBtn').disabled = false;
  }
}

async function finishSale() {
  if (finishingSale || $('#finishBtn').disabled) return;
  await bookSale(cashValue());
}

$('#finishBtn').addEventListener('click', finishSale);

/* ------------------------------------------------------ charging as utang */
// The customer cannot pay now, so the sale is written against their name. The
// items leave the shelf immediately; whatever they hand over today is money
// taken today, and the rest waits on the Utang screen.
function customerNames() {
  const names = new Set();
  for (const row of state.credit || []) names.add(row.customer);
  for (const sale of state.sales || []) if (sale.credit && sale.customer) names.add(sale.customer);
  return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

function utangValues() {
  const total = cartTotal();
  const paid = Math.min(total, Math.max(0, Math.round((Number($('#utangPaidNow').value) || 0) * 100) / 100));
  return { total, paid, owed: Math.round((total - paid) * 100) / 100 };
}

function renderUtangHint() {
  const { total, paid, owed } = utangValues();
  $('#utangTotal').textContent = peso(total);
  $('#utangBalance').textContent = peso(owed);
  $('#utangHint').textContent =
    owed <= 0
      ? 'Paid in full — nothing will be added to the utang list.'
      : paid > 0
        ? `${peso(paid)} now, ${peso(owed)} to pay later.`
        : `The whole ${peso(total)} goes on the list for this name.`;
}

function openUtang() {
  if (!state.cart.length) return;
  $('#utangName').value = '';
  $('#utangPaidNow').value = '';
  $('#utangNames').innerHTML = customerNames()
    .map((name) => `<option value="${esc(name)}"></option>`)
    .join('');
  renderUtangHint();
  closeModal('modal-pay');
  openModal('modal-utang');
  setTimeout(() => $('#utangName').focus(), 30);
}

$('#utangOpenBtn').addEventListener('click', openUtang);
$('#utangPaidNow').addEventListener('input', renderUtangHint);

$('#utangForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const customer = $('#utangName').value.trim();
  if (customer.length < 2) {
    $('#utangHint').textContent = 'Type the name of the customer.';
    $('#utangName').focus();
    return;
  }
  const { paid } = utangValues();
  await bookSale(paid, { credit: true, customer });
});

/* -------------------------------------------------------------- receipts */
function receiptHtml(sale) {
  const when = new Date(sale.at);
  const lines = sale.items
    .map((line) => {
      const { offer, groups, rest } = bundleSplit(line);
      const unit = peso(line.price);
      const detail = offer
        ? [
            groups ? `${groups} × ${offer.qty} for ${peso(offer.price)}` : '',
            rest ? `${rest} × ${unit}` : '',
          ]
            .filter(Boolean)
            .join(' + ')
        : `${line.qty} × ${unit}`;
      return `
      <div class="receipt-line"><span>${esc(line.name)}</span><span>${peso(lineTotal(line))}</span></div>
      <div class="receipt-line qty"><span>&nbsp;&nbsp;${detail}</span><span></span></div>`;
    })
    .join('');

  return `
    <div class="receipt-store">${esc(state.settings.storeName)}</div>
    <div class="receipt-when">${when.toLocaleString('en-PH', {
      dateStyle: 'full',
      timeStyle: 'short',
    })}</div>
    <div class="receipt-rule"></div>
    ${sale.voided ? '<div class="receipt-void">VOIDED</div>' : ''}
    ${lines}
    <div class="receipt-rule"></div>
    <div class="receipt-line big"><span>TOTAL</span><span>${peso(sale.total)}</span></div>
    ${
      sale.credit
        ? `<div class="receipt-line"><span>UTANG — ${esc(sale.customer)}</span><span></span></div>
    <div class="receipt-line"><span>Paid now</span><span>${peso(sale.paid)}</span></div>
    <div class="receipt-line"><span>${sale.owed > 0 ? 'Still to pay' : 'Paid in full'}</span><span>${peso(sale.owed || 0)}</span></div>`
        : `<div class="receipt-line"><span>Cash given</span><span>${peso(sale.paid)}</span></div>
    <div class="receipt-line"><span>Change</span><span>${peso(sale.change)}</span></div>`
    }
    <div class="receipt-thanks">Salamat po! Please come again.</div>`;
}

// The receipt is drawn beside the cash box while the money is still on the
// counter, so it reads exactly like the slip that will be printed: the cart, the
// cash typed and the change that follows. Printing from here prints that paper.
function renderPayPreview() {
  const total = cartTotal();
  const paid = cashValue();
  $('#payPaper').innerHTML = receiptHtml({
    at: new Date().toISOString(),
    items: state.cart,
    total,
    paid,
    // Cash short of the total is never shown as change; the sale cannot be booked
    // until it covers the total anyway.
    change: Math.max(0, Math.round((paid - total) * 100) / 100),
  });
}

$('#payPrintBtn').addEventListener('click', () => window.print());
$('#viewPrintBtn').addEventListener('click', () => window.print());

/* --------------------------------------------------------------- history */
function isToday(iso) {
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

// Money the till actually took for a sale. A sale charged to a name only hands
// over what was paid at the counter, so the rest of it is never counted as
// money taken — it is added later, when the customer pays.
function saleCash(sale) {
  if (!sale) return 0;
  if (!sale.credit) return Number(sale.total) || 0;
  return Math.max(0, Math.min(Number(sale.paid) || 0, Number(sale.total) || 0));
}

function updateToday() {
  // A voided sale never happened as far as the day's takings go, so it is left
  // out of every figure here and in the header. Money collected on utang counts
  // on the day it was handed over.
  const today = state.sales.filter((s) => !s.voided && isToday(s.at));
  const fromSales = today.reduce((sum, s) => sum + saleCash(s), 0);
  const money = Math.round((fromSales + creditCollectedToday()) * 100) / 100;
  $('#todayTotal').textContent = peso(money);
  $('#statSales').textContent = String(today.length);
  $('#statTotal').textContent = peso(money);
  $('#statItems').textContent = String(today.reduce((sum, s) => sum + (s.count || 0), 0));

  // Profit only counts the sales that know what they cost. Selling an item with
  // no original price is not free stock, so those sales are left out rather than
  // counted as pure profit.
  const priced = today.filter((s) => saleHasCost(s));
  $('#statProfit').textContent = priced.length
    ? peso(priced.reduce((sum, s) => sum + saleProfit(s), 0))
    : '—';
}

// Profit is selling price minus what the shop paid for the item — the "Original
// price" typed on the product — frozen onto the line on the day of the sale, so
// an old receipt keeps the profit it really made after prices change. Sales
// recorded while that figure was briefly called "cost" carry it under that name.
function lineCost(line) {
  const original = Number(line && line.originalPrice);
  if (original > 0) return original;
  return Math.max(0, Number(line && line.cost) || 0);
}

function saleHasCost(sale) {
  return (sale.items || []).some((line) => lineCost(line) > 0);
}

function saleProfit(sale) {
  const paid = (sale.items || []).reduce(
    (sum, line) => sum + lineCost(line) * (Number(line.qty) || 0),
    0
  );
  return Math.round((sale.total - paid) * 100) / 100;
}

/* The Sales screen can be narrowed to one day, to one item, or to both. What it
   is narrowed to is kept here beside the last answer, so re-drawing the list
   after a void does not have to ask the database again. */
const histFilter = { date: '', text: '', sales: null, seq: 0 };
// Whether the rows put out of the way are shown too. Hiding a sale changes no
// figure anywhere: it only takes a row out of this list.
let histShowHidden = false;

// The day a sale was rung up on, read on this computer's calendar rather than in
// UTC: a sale at 7pm here must not land on tomorrow's page.
function dayKey(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

// A day typed into the box is a day on this computer, so the search covers local
// midnight up to the last millisecond before the next one.
function dayBounds(day) {
  const [year, month, date] = day.split('-').map(Number);
  const start = new Date(year, month - 1, date, 0, 0, 0, 0);
  const end = new Date(year, month - 1, date + 1, 0, 0, 0, 0);
  return { from: start.toISOString(), to: new Date(end.getTime() - 1).toISOString() };
}

function dayLabel(key) {
  if (key === dayKey(new Date().toISOString())) return 'Today';
  const back = new Date();
  back.setDate(back.getDate() - 1);
  if (key === dayKey(back.toISOString())) return 'Yesterday';
  const [year, month, date] = key.split('-').map(Number);
  return new Date(year, month - 1, date).toLocaleDateString('en-PH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

// A day's own line: its name, how many sales it holds, and what came in. Voided
// sales stay listed underneath but are left out of that money.
function histDayHtml(key, sales) {
  const onDay = sales.filter((sale) => dayKey(sale.at) === key);
  const live = onDay.filter((sale) => !sale.voided);
  const voided = onDay.length - live.length;
  // Utang collected on that day is money in the drawer for it, even though the
  // sale it belongs to was rung up earlier.
  const money = Math.round(
    (live.reduce((sum, sale) => sum + saleCash(sale), 0) + (creditByDay().get(key) || 0)) * 100
  ) / 100;
  return `
    <div class="hist-day">
      <div class="hist-day-name">${esc(dayLabel(key))}</div>
      <div class="hist-day-sum">${live.length} sale(s)${voided ? `, ${voided} voided` : ''}</div>
      <div class="hist-day-total">${peso(money)}</div>
    </div>`;
}

// The row names what was sold, so reading back down the day works like reading
// the baskets themselves. While an item is being searched for, only the items
// that matched are named — that is why the sale is in the list.
function histItemsText(sale) {
  const lines = (sale.items || []).filter((line) => line && line.name);
  if (!lines.length) return `${sale.count || 0} item(s)`;
  const hits = histFilter.text
    ? lines.filter((line) => String(line.name).toLowerCase().includes(histFilter.text))
    : lines;
  const shown = hits.length ? hits : lines;
  const named = shown.slice(0, 4).map((line) => {
    const qty = Math.max(1, Math.round(Number(line.qty) || 1));
    return `${esc(line.name)}${qty > 1 ? ` ×${qty}` : ''}`;
  });
  const more = shown.length - named.length;
  return more > 0 ? `${named.join(', ')} +${more} more` : named.join(', ');
}

function histRowHtml(sale) {
  const when = new Date(sale.at).toLocaleTimeString('en-PH', { timeStyle: 'short' });
  return `
      <div class="hist-row${sale.voided ? ' is-voided' : ''}${
        sale.hidden ? ' is-hidden' : ''
      }" data-id="${esc(sale.id)}">
        <div class="hist-when">${when}</div>
        <div class="hist-items">${histItemsText(sale)}${
          sale.voided ? '<span class="void-tag">Voided</span>' : ''
        }${sale.credit ? `<span class="void-tag utang-tag">Utang — ${esc(sale.customer)}</span>` : ''}${
          sale.hidden ? '<span class="void-tag hide-tag">Hidden</span>' : ''
        }</div>
        <div class="hist-money">
          <div class="hist-total">${peso(saleCash(sale))}${
            sale.credit ? `<span class="utang-note">of ${peso(sale.total)}</span>` : ''
          }</div>
          ${
            !sale.voided && saleHasCost(sale)
              ? `<div class="hist-profit">${saleProfit(sale) < 0 ? '−' : ''}${peso(
                  Math.abs(saleProfit(sale))
                )} profit</div>`
              : ''
          }
        </div>
        <button type="button" class="btn btn-ghost" data-act="view">See receipt</button>
        ${
          sale.voided
            ? ''
            : '<button type="button" class="btn btn-ghost" data-act="void">Void sale</button>'
        }
        ${
          sale.hidden
            ? '<button type="button" class="btn btn-ghost" data-act="unhide">Unhide</button>'
            : '<button type="button" class="btn btn-ghost" data-act="hide">Hide</button>'
        }
      </div>`;
}

// What a search found, added up over every sale it returned rather than only the
// page listed below it: the profit on the sales whose items know what they cost.
// A voided sale is left out, and with no cost typed anywhere the profit is
// unknown rather than zero, so the screen never claims a profit it cannot know.
function histFoundProfit(found) {
  const priced = found.filter((sale) => !sale.voided && saleHasCost(sale));
  return priced.length
    ? Math.round(priced.reduce((sum, sale) => sum + saleProfit(sale), 0) * 100) / 100
    : null;
}

function renderHistory() {
  updateToday();
  const filtered = !!(histFilter.date || histFilter.text);
  const found = filtered ? histFilter.sales || [] : state.sales;
  const sales = found.slice(0, 300);
  $('#histClearBtn').hidden = !filtered;
  // A hidden row keeps its place in the day's money, so the day line is worked
  // out from every sale of that day and only the row itself is left out.
  const hiddenCount = found.filter((sale) => sale.hidden).length;
  $('#histHiddenBtn').hidden = hiddenCount === 0;
  $('#histHiddenCount').textContent = hiddenCount;
  $('#histHiddenLabel').textContent = histShowHidden ? 'Show hidden' : 'Hidden';
  const shown = histShowHidden ? sales : sales.filter((sale) => !sale.hidden);
  // Searching a day also answers what that day made: the count and the profit
  // sit in the same line, so the day picked in the box is read in one glance.
  const profit = histFoundProfit(found);
  $('#histNote').textContent = filtered
    ? `${found.length} sale(s) found${
        histFilter.date
          ? ` on ${new Date(`${histFilter.date}T00:00:00`).toLocaleDateString('en-PH', {
              dateStyle: 'long',
            })}`
          : ''
      } · ${profit === null ? 'profit —' : `profit ${peso(profit)}`}`
    : '';
  $('#histNote').title =
    filtered && profit === null
      ? 'No item in these sales has an Original price typed, so there is no profit to count.'
      : '';
  const list = $('#histList');
  if (!sales.length) {
    list.innerHTML = filtered
      ? `<div class="empty-state"><span class="big">🔎</span>${
          histFilter.text ? 'No sale has that item.' : 'No sales on that day.'
        }<br />Clear the day or the item to see everything.</div>`
      : `<div class="empty-state"><span class="big">🧾</span>No sales yet today.<br />Finished sales appear here.</div>`;
    return;
  }
  if (!shown.length) {
    list.innerHTML = `<div class="empty-state"><span class="big">🙈</span>Every sale here is hidden.<br />Press <b>Hidden ${hiddenCount}</b> above to see them.</div>`;
    return;
  }
  const rows = [];
  let current = '';
  for (const sale of shown) {
    const key = dayKey(sale.at);
    if (key !== current) {
      rows.push(histDayHtml(key, sales));
      current = key;
    }
    rows.push(histRowHtml(sale));
  }
  list.innerHTML = rows.join('');
}

// Asks the database for the sales the two boxes describe. With both of them empty
// there is nothing to ask: the newest sales already in memory will do.
async function refreshHistory() {
  const date = $('#histDate').value;
  const text = $('#histSearch').value.trim();
  histFilter.date = date;
  histFilter.text = text.toLowerCase();
  histFilter.seq += 1;
  const seq = histFilter.seq;
  if (!date && !text) {
    histFilter.sales = null;
    renderHistory();
    return;
  }
  const bounds = date ? dayBounds(date) : { from: '', to: '' };
  try {
    const found = await window.api.searchSales({
      from: bounds.from,
      to: bounds.to,
      text,
      limit: 500,
    });
    if (seq !== histFilter.seq) return; // a newer search has answered already
    histFilter.sales = found || [];
  } catch (err) {
    if (seq !== histFilter.seq) return;
    histFilter.sales = [];
    toast(err.message || 'Those sales could not be read.', { error: true, duration: 7000 });
  }
  renderHistory();
}

// The sale behind a row, whichever list the row came from: the newest sales in
// memory, or the ones a day/item search fetched from the database.
function findSale(id) {
  return (
    (histFilter.sales || []).find((sale) => sale.id === id) ||
    state.sales.find((sale) => sale.id === id)
  );
}

$('#histList').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-act]');
  if (!button) return;
  const row = button.closest('.hist-row');
  const sale = findSale(row.dataset.id);
  if (!sale) return;
  if (button.dataset.act === 'void') {
    voidSale(sale);
    return;
  }
  if (button.dataset.act === 'hide' || button.dataset.act === 'unhide') {
    hideSale(sale, button.dataset.act === 'hide');
    return;
  }
  $('#viewPaper').innerHTML = receiptHtml(sale);
  openModal('modal-view');
});

$('#histDate').addEventListener('change', () => refreshHistory());

// Typing is debounced, so a search runs once the shopkeeper pauses rather than
// once per letter.
let histTyping = 0;
$('#histSearch').addEventListener('input', () => {
  clearTimeout(histTyping);
  histTyping = setTimeout(() => refreshHistory(), 250);
});

$('#histClearBtn').addEventListener('click', () => {
  clearTimeout(histTyping);
  $('#histDate').value = '';
  $('#histSearch').value = '';
  refreshHistory();
});

$('#histHiddenBtn').addEventListener('click', () => {
  histShowHidden = !histShowHidden;
  renderHistory();
});

// Voiding puts the items back on the shelf and keeps the record, flagged: the
// day's takings stop counting it, but the shop can still see that it happened.
async function voidSale(sale) {
  const ok = await confirmBox(
    'Void this sale?',
    `${peso(sale.total)} — its ${sale.count || 0} item(s) go back into the inventory and the sale is marked voided.`,
    'Yes, void it'
  );
  if (!ok) return;
  const allowed = await guardPin(
    'PIN to void a sale',
    `${peso(sale.total)} — its ${sale.count || 0} item(s) go back into the inventory.`
  );
  if (!allowed) return;
  try {
    const result = await window.api.voidSale(sale.id);
    sale.voided = true;
    // A searched-for row is a separate copy, so the sale in memory has to be
    // marked too or today's figures would keep counting it.
    const known = state.sales.find((s) => s.id === sale.id);
    if (known) known.voided = true;
    // Stock moved on the main side, so the inventory in memory is now stale.
    state.products = (await window.api.listProducts()) || [];
    renderInventory();
    // A charged sale takes its utang off the ledger with it.
    await loadCredit();
    renderHistory();
    updateToday();
    beep('done');
    const back = `${(result && result.returned) || 0} item(s) back in stock`;
    toast(
      result && result.missing
        ? `Sale voided — ${back}. ${result.missing} item(s) are no longer in the inventory.`
        : `Sale voided — ${back}.`
    );
  } catch (err) {
    beep('bad');
    toast(err.message || 'The sale could not be voided.', { error: true, duration: 7000 });
  }
}

// Hiding a row only sets it aside: the sale is still in the day's money and its
// stock is untouched, so nothing on the books changes and Unhide brings it back.
async function hideSale(sale, hidden) {
  try {
    const saved = await window.api.hideSale(sale.id, hidden);
    sale.hidden = !!(saved && saved.hidden);
    // A searched-for row is its own copy, so the sale kept in memory follows too.
    const known = state.sales.find((s) => s.id === sale.id);
    if (known) known.hidden = sale.hidden;
    const found = (histFilter.sales || []).find((s) => s.id === sale.id);
    if (found) found.hidden = sale.hidden;
    renderHistory();
    toast(
      hidden
        ? `Sale hidden. It still counts in the day — press Hidden ${$('#histHiddenCount').textContent} to see it again.`
        : 'Sale is back in the list.'
    );
  } catch (err) {
    beep('bad');
    toast(err.message || 'That sale could not be hidden.', { error: true, duration: 7000 });
  }
}

/* ----------------------------------------------------------------- gcash */
// GCash cash in / cash out is money over the counter that is not a sale: no item
// is sold and no stock moves, so it lives in its own tab and its own table. The
// reference number is the one the GCash app shows, which is how a transaction is
// found again when the two sides have to agree on the day's total.
let gcashType = 'in';
// What the list is narrowed to: a day, or nothing for the newest records. The
// cards above always talk about today, whatever day is being looked at.
const gcashFilter = { date: '', rows: null, seq: 0 };

function gcashWhen(iso) {
  const when = new Date(iso);
  return isToday(iso)
    ? when.toLocaleTimeString('en-PH', { timeStyle: 'short' })
    : when.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
}

// The records on screen: one day when a day is picked, otherwise the newest ones.
function gcashShownRows() {
  return gcashFilter.date ? gcashFilter.rows || [] : state.gcash || [];
}

function renderGcash() {
  // The cards describe one day: today, or the day picked in the box — what came
  // in, what went out, the service fees charged, the change left for cash-outs
  // and what the wallet should still be holding (change + in − out). The totals
  // are added up by the database, not from the list below, which is capped.
  const cashIn = state.gcashIn;
  const cashOut = state.gcashOut;
  const fee = state.gcashFee;
  const left = Math.round((state.gcashFund + cashIn - cashOut) * 100) / 100;
  const day = gcashFilter.date
    ? ` on ${new Date(`${gcashFilter.date}T00:00:00`).toLocaleDateString('en-PH', {
        dateStyle: 'medium',
      })}`
    : ' today';
  $('#gcashFundLabel').textContent = `GCash change${day}`;
  $('#gcashInLabel').textContent = `Cash in${day}`;
  $('#gcashOutLabel').textContent = `Cash out${day}`;
  $('#gcashFeeLabel').textContent = `Service fee${day}`;
  $('#gcashLeftLabel').textContent = `Left in GCash${day}`;
  $('#gcashLoadLabel').textContent = `Load profit${day}`;
  $('#gcashFundChip').title = state.gcashFund
    ? `GCash change${day}: ${peso(state.gcashFund)} — click to change it`
    : `No GCash change${day} — click to set it`;
  $('#gcashFundAmount').textContent = peso(state.gcashFund);
  $('#gcashInTotal').textContent = peso(cashIn);
  $('#gcashOutTotal').textContent = peso(cashOut);
  $('#gcashFeeTotal').textContent = peso(fee);
  $('#gcashLeft').textContent = peso(left);
  // Load profit sits beside the GCash cards because the load is paid and paid
  // back through the wallet; it is never folded into "Left in GCash", which
  // stays the change plus what came in less what went out.
  $('#gcashLoadProfit').textContent = peso(state.loadProfitDay);
  const filtered = !!gcashFilter.date;
  const shown = gcashShownRows();
  $('#gcashClearBtn').hidden = !filtered;
  $('#gcashNote').textContent = filtered
    ? `${shown.length} record(s) on ${new Date(`${gcashFilter.date}T00:00:00`).toLocaleDateString(
        'en-PH',
        { dateStyle: 'long' }
      )}`
    : '';
  const list = $('#gcashList');
  if (!shown.length) {
    list.innerHTML = filtered
      ? `<div class="empty-state"><span class="big">🔎</span>Nothing recorded on that day.<br />Clear the day to see everything.</div>`
      : `<div class="empty-state"><span class="big">💸</span>No GCash recorded yet.<br />What you cash in or cash out appears here.</div>`;
    return;
  }
  list.innerHTML = shown
    .map((row) => {
      const moneyIn = row.type !== 'out';
      const fee = Number(row.payment) || 0;
      return `
      <div class="gcash-row ${moneyIn ? 'is-in' : 'is-out'}" data-id="${esc(row.id)}">
        <div class="gcash-when">${gcashWhen(row.at)}</div>
        <div class="gcash-kind">${moneyIn ? 'Cash in' : 'Cash out'}</div>
        <div class="gcash-ref">Ref ${esc(row.reference)}</div>
        <div class="gcash-money">
          <div class="gcash-amount">${moneyIn ? '+' : '−'}${peso(row.amount)}</div>
          ${fee > 0 ? `<div class="gcash-fee">+ ${peso(fee)} fee</div>` : ''}
        </div>
        <div class="gcash-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-act="edit">✏️ Edit</button>
          <button
            type="button"
            class="btn btn-ghost btn-sm btn-danger"
            data-act="delete"
            aria-label="Delete this ${moneyIn ? 'cash in' : 'cash out'} of ${peso(row.amount)}"
          >✕ Delete</button>
        </div>
      </div>`;
    })
    .join('');
}

$('#gcashTypes').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-type]');
  if (!button) return;
  gcashType = button.dataset.type;
  $$('#gcashTypes .gcash-chip').forEach((chip) => chip.classList.toggle('active', chip === button));
  $('#gcashAmount').focus();
});

$('#gcashForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const save = $('#gcashForm button[type="submit"]');
  save.disabled = true;
  try {
    const record = await window.api.createGcash({
      type: gcashType,
      amount: $('#gcashAmount').value,
      reference: $('#gcashRef').value,
      payment: $('#gcashPayment').value,
    });
    state.gcash.unshift(record);
    $('#gcashAmount').value = '';
    $('#gcashRef').value = '';
    $('#gcashPayment').value = '';
    await refreshGcash();
    beep('done');
    toast(`GCash ${record.type === 'out' ? 'cash out' : 'cash in'} of ${peso(record.amount)} saved.`);
    $('#gcashAmount').focus();
  } catch (err) {
    beep('bad');
    toast(err.message || 'The GCash record could not be saved.', { error: true, duration: 7000 });
  } finally {
    save.disabled = false;
  }
});

// A record typed wrongly is corrected in place: its own time is kept, so the day
// it belongs to — and the cards that add it up — stay where they are.
let gcashEditId = '';

function openGcashEdit(record) {
  const moneyIn = record.type !== 'out';
  gcashEditId = record.id;
  $('#gcashEditWhen').textContent = `${moneyIn ? 'Cash in' : 'Cash out'} of ${peso(
    record.amount
  )} recorded ${gcashWhen(record.at)} — change what was typed wrongly and save.`;
  $$('#gcashEditTypes .gcash-chip').forEach((chip) =>
    chip.classList.toggle('active', (chip.dataset.type === 'out') === !moneyIn)
  );
  $('#gcashEditAmount').value = record.amount;
  $('#gcashEditRef').value = record.reference;
  $('#gcashEditPayment').value = Number(record.payment) ? record.payment : '';
  openModal('modal-gcash-edit');
  setTimeout(() => {
    $('#gcashEditAmount').focus();
    $('#gcashEditAmount').select();
  }, 30);
}

$('#gcashEditTypes').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-type]');
  if (!button) return;
  $$('#gcashEditTypes .gcash-chip').forEach((chip) => chip.classList.toggle('active', chip === button));
  $('#gcashEditAmount').focus();
});

$('#gcashList').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-act]');
  if (!button) return;
  const row = button.closest('.gcash-row');
  const record = row && (gcashShownRows().find((r) => r.id === row.dataset.id) || null);
  if (!record) return;
  const moneyIn = record.type !== 'out';

  if (button.dataset.act === 'edit') return openGcashEdit(record);

  if (button.dataset.act === 'delete') {
    const ok = await confirmBox(
      'Delete this GCash record?',
      `${moneyIn ? 'Cash in' : 'Cash out'} of ${peso(record.amount)} on ref ${
        record.reference
      } will be removed, and the day's cards will no longer count it. This cannot be undone.`,
      'Yes, delete'
    );
    if (!ok) return;
    const allowed = await guardPin(
      'PIN to delete a GCash record',
      `${moneyIn ? 'Cash in' : 'Cash out'} of ${peso(record.amount)} on ref ${record.reference}.`
    );
    if (!allowed) return;
    try {
      await window.api.deleteGcash(record.id);
      state.gcash = (state.gcash || []).filter((r) => r.id !== record.id);
      if (gcashFilter.rows) gcashFilter.rows = gcashFilter.rows.filter((r) => r.id !== record.id);
      await refreshGcash();
      toast(`Deleted the GCash ${moneyIn ? 'cash in' : 'cash out'} of ${peso(record.amount)}.`);
    } catch (err) {
      toast(err.message || 'That GCash record could not be deleted.', { error: true, duration: 7000 });
    }
  }
});

$('#gcashEditForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!gcashEditId) return;
  const active = $('#gcashEditTypes .gcash-chip.active');
  const save = $('#gcashEditForm button[type="submit"]');
  save.disabled = true;
  try {
    const saved = await window.api.updateGcash({
      id: gcashEditId,
      type: active ? active.dataset.type : 'in',
      amount: $('#gcashEditAmount').value,
      reference: $('#gcashEditRef').value,
      payment: $('#gcashEditPayment').value,
    });
    state.gcash = (state.gcash || []).map((r) => (r.id === saved.id ? saved : r));
    if (gcashFilter.rows) {
      gcashFilter.rows = gcashFilter.rows.map((r) => (r.id === saved.id ? saved : r));
    }
    gcashEditId = '';
    closeModal('modal-gcash-edit');
    await refreshGcash();
    beep('done');
    toast(
      `GCash record changed: ${saved.type === 'out' ? 'cash out' : 'cash in'} of ${peso(
        saved.amount
      )}.`
    );
  } catch (err) {
    beep('bad');
    toast(err.message || 'The GCash record could not be changed.', { error: true, duration: 7000 });
  } finally {
    save.disabled = false;
  }
});

// Asks the database for the day the screen is showing: the records when a date is
// picked, and always that day's cash in, cash out, service fees and GCash change.
// The cards come from the database because the list below is capped and could
// understate a busy day; a failed look-up leaves them as they were.
async function refreshGcash() {
  const date = $('#gcashDate').value;
  const day = date || localIsoDate(new Date());
  const bounds = dayBounds(day);
  gcashFilter.date = date;
  gcashFilter.seq += 1;
  const seq = gcashFilter.seq;

  let listError = null;
  const [totals, fund, found, loadDay] = await Promise.all([
    window.api.gcashTotals(bounds.from, bounds.to).catch(() => null),
    window.api.getGcashFund(day).catch(() => null),
    date
      ? window.api.gcashForDay(bounds.from, bounds.to).catch((err) => {
          listError = err;
          return null;
        })
      : Promise.resolve(null),
    window.api.loadTotals(bounds.from, bounds.to).catch(() => null),
  ]);
  if (seq !== gcashFilter.seq) return; // a newer date has answered already

  if (totals) {
    state.gcashIn = Number(totals.in) || 0;
    state.gcashOut = Number(totals.out) || 0;
    state.gcashFee = Number(totals.fee) || 0;
  }
  if (fund !== null) state.gcashFund = Number(fund) || 0;
  state.loadProfitDay = moneyRound(loadDay && loadDay.profit);
  state.gcashFundDay = day;
  gcashFilter.rows = date ? found || [] : null;
  renderGcash();
  if (listError) {
    toast(listError.message || 'That day could not be read.', { error: true, duration: 7000 });
  }
}

$('#gcashDate').addEventListener('change', () => refreshGcash());

$('#gcashClearBtn').addEventListener('click', () => {
  $('#gcashDate').value = '';
  refreshGcash();
});

// The float left in GCash for cash-outs. The card edits the day being looked at,
// and a day with no figure of its own has none: a new day opens at ₱0.00.
$('#gcashFundChip').addEventListener('click', () => {
  $('#gcashFundTitle').textContent = gcashFilter.date
    ? `GCash change for ${new Date(`${gcashFilter.date}T00:00:00`).toLocaleDateString('en-PH', {
        dateStyle: 'medium',
      })}`
    : 'GCash change for today';
  $('#gcashFundInput').value = state.gcashFund ? state.gcashFund : '';
  openModal('modal-gcash-fund');
  setTimeout(() => {
    $('#gcashFundInput').focus();
    $('#gcashFundInput').select();
  }, 30);
});

$('#gcashFundForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const amount = Math.max(0, Math.round((Number($('#gcashFundInput').value) || 0) * 100) / 100);
  const day = gcashFilter.date || localIsoDate(new Date());
  try {
    const saved = await window.api.setGcashFund(day, amount);
    state.gcashFund = Number(saved && saved.amount) || 0;
    state.gcashFundDay = (saved && saved.day) || day;
    closeModal('modal-gcash-fund');
    await refreshGcash();
    toast(amount ? `GCash change saved: ${peso(amount)}` : 'GCash change cleared.');
  } catch (err) {
    toast(errText(err), { error: true, duration: 7000 });
  }
});

/* ----------------------------------------------------------------- money */
// What the store is holding, kept by where it came from: the shop's counter,
// GCash, the food business. Each source has a balance — everything put in for
// that source, less everything taken out — and every entry is listed underneath,
// newest first, so a figure typed wrongly can be seen and deleted.
let moneyType = 'in';
// The old entry the Count it dialog is moving onto a pot the shop keeps itself.
let moneyCountId = null;

function moneyWhen(iso) {
  const when = new Date(iso);
  return isToday(iso)
    ? when.toLocaleTimeString('en-PH', { timeStyle: 'short' })
    : when.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
}

// A peso figure that never runs into float noise: everything here is money.
const moneyRound = (n) => Math.round((Number(n) || 0) * 100) / 100;

function renderMoney() {
  const sources = state.moneySources || [];
  const counter = state.moneyCounter || {
    sales: 0,
    collected: 0,
    gcash: 0,
    loads: 0,
    moneyOut: 0,
    total: 0,
  };
  const typedTotal = moneyRound(sources.reduce((sum, row) => sum + row.balance, 0));
  $('#moneyTotal').textContent = peso(moneyRound(counter.total + typedTotal));
  $('#moneySources').textContent = String(sources.length + 1);
  $('#moneyIn').textContent = peso(state.moneyIn);
  $('#moneyOut').textContent = peso(state.moneyOut);

  // Money that is listed but left out of the total says so here, above the cards:
  // without it the money on hand looks short with nothing to explain the gap.
  const left = state.moneyNotCounted || { total: 0, entries: 0 };
  const notice = $('#moneyNotCounted');
  if (left.entries > 0) {
    notice.innerHTML = `
      <span class="money-notice-title">${peso(left.total)} in ${left.entries} old ${
      left.entries === 1 ? 'entry is' : 'entries are'
    } not counted</span>
      <span class="money-notice-text">The counter already holds that cash — sales, utang, GCash and load profit are counted from their own records, so a row typed as <b>Store</b>, or as <b>GCash</b> money in, is left out of the total. Press <b>➕ Count it</b> to keep that money under a pot you keep yourself, or delete the row if the counter already has the cash.</span>`;
    notice.hidden = false;
  } else {
    notice.hidden = true;
    notice.innerHTML = '';
  }

  // The counter is counted, not typed, so its card is not a button: there is
  // nothing to enter for it and nothing to press. One card per typed source
  // follows, and pressing one fills the form with that source, so a new figure
  // for the same place takes one click.
  $('#moneySourceCards').innerHTML =
    `<div class="money-source-card is-calculated" title="Counted from Sales, Utang and GCash">
        <span class="money-source-name">Counter</span>
        <span class="money-source-balance">${peso(counter.total)}</span>
        <span class="money-source-note">Sales ${peso(counter.sales)} · utang ${peso(
      counter.collected
    )} · GCash ${peso(counter.gcash)} · load ${peso(counter.loads)} · out ${peso(
      counter.moneyOut
    )}</span>
      </div>` +
    sources
      .map(
        (row) => `
      <button
        type="button"
        class="money-source-card ${row.balance < 0 ? 'negative' : ''}"
        data-source="${esc(row.source)}"
        title="Add money for ${esc(row.source)}"
      >
        <span class="money-source-name">${esc(row.source)}</span>
        <span class="money-source-balance">${peso(row.balance)}</span>
        <span class="money-source-note">${row.entries} ${row.entries === 1 ? 'entry' : 'entries'}</span>
      </button>`
    )
    .join('');

  // Sources already used are offered in the box, so the same name is spelled
  // the same way every time and its money stays on one line.
  $('#moneySourceList').innerHTML = sources
    .map((row) => `<option value="${esc(row.source)}"></option>`)
    .join('');

  const list = $('#moneyList');
  if (!state.money.length) {
    list.innerHTML = `<div class="empty-state"><span class="big">💰</span>No money entries yet.<br />The counter is counted for you from Sales, Utang and GCash. Add a source here only for money kept somewhere else — the rice bowls, a bank, capital.</div>`;
    return;
  }
  list.innerHTML = state.money
    .map((row) => {
      const moneyIn = row.type !== 'out';
      // An old row left out of every figure keeps its place in the list, but it
      // says so: the same cash is counted from sales, utang or GCash already.
      const counted = row.counted !== false;
      return `
      <div class="money-row ${moneyIn ? 'is-in' : 'is-out'}${
        counted ? '' : ' is-uncounted'
      }" data-id="${esc(row.id)}">
        <div class="money-when">${moneyWhen(row.at)}</div>
        <div class="money-source">
          <span>${esc(row.source)}</span>${
            counted
              ? ''
              : '<span class="money-badge" title="The counter already holds this cash, so this row is left out of the total">Not counted</span>'
          }
        </div>
        <div class="money-note">${esc(row.note || '')}</div>
        <div class="money-amount ${moneyIn ? '' : 'is-out'}${
        counted ? '' : ' is-uncounted'
      }">${moneyIn ? '+' : '−'}${peso(row.amount)}</div>
        <div class="money-actions">${
          counted
            ? ''
            : `
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            data-act="count"
            aria-label="Count this money in of ${peso(row.amount)} under a pot you keep"
          >➕ Count it</button>`
        }
          <button
            type="button"
            class="btn btn-ghost btn-sm btn-danger"
            data-act="delete"
            aria-label="Delete this ${moneyIn ? 'money in' : 'money out'} of ${peso(row.amount)}"
          >✕ Delete</button>
        </div>
      </div>`;
    })
    .join('');
}

// The balances, today's figures and the day's close come from the database,
// which adds up every entry; the list below is only the newest page of them.
async function loadMoney() {
  try {
    const day = localIsoDate(new Date());
    const today = dayBounds(day);
    const [data, close] = await Promise.all([
      window.api.moneyOverview(today.from, today.to),
      window.api.getDayClose(day).catch(() => null),
    ]);
    state.money = (data && data.rows) || [];
    state.moneySources = (data && data.sources) || [];
    state.moneyCounter = (data && data.counter) || null;
    state.moneyNotCounted = (data && data.notCounted) || null;
    state.moneyIn = Number(data && data.todayIn) || 0;
    state.moneyOut = Number(data && data.todayOut) || 0;
    state.moneyClose = close || null;
    renderMoney();
    renderMoneyClose();
  } catch (err) {
    toast(err.message || 'The money list could not be read.', { error: true, duration: 7000 });
  }
}

/* ------------------------------------------------------- ending the day */
// The day's close, counted from the records the app already keeps: what the
// counter took (sales and utang collections), the profit on the sales that know
// what they cost, what customers still owe, and where GCash stands. Nothing is
// typed and nothing is added to a balance — the same cash is never counted
// twice.
function dayFigures(data) {
  const sales = (data.sales || []).filter((sale) => !sale.voided);
  const cashSales = moneyRound(sales.reduce((sum, sale) => sum + saleCash(sale), 0));
  const collected = moneyRound(
    (data.payments || [])
      .filter((payment) => isToday(payment.at))
      .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0)
  );
  const priced = sales.filter((sale) => saleHasCost(sale));
  const gcashIn = moneyRound(data.gcashTotals && data.gcashTotals.in);
  const gcashOut = moneyRound(data.gcashTotals && data.gcashTotals.out);
  const gcashFee = moneyRound(data.gcashTotals && data.gcashTotals.fee);
  const counter = moneyRound(data.overview && data.overview.counter && data.overview.counter.total);
  const pots = (data.overview && data.overview.sources) || [];
  return {
    sales: sales.length,
    takings: moneyRound(cashSales + collected),
    cashSales,
    collected,
    profit: moneyRound(priced.reduce((sum, sale) => sum + saleProfit(sale), 0)),
    profitKnown: priced.length > 0,
    owed: moneyRound(
      (data.credit || [])
        .filter((row) => row.balance > 0.004)
        .reduce((sum, row) => sum + row.balance, 0)
    ),
    gcashIn,
    gcashOut,
    gcashFee,
    gcashLeft: moneyRound((Number(data.gcashFund) || 0) + gcashIn - gcashOut),
    moneyOut: moneyRound(data.overview && data.overview.todayOut),
    counter,
    onHand: moneyRound(counter + pots.reduce((sum, row) => sum + row.balance, 0)),
  };
}

function renderMoneyClose() {
  const box = $('#moneyClose');
  const close = state.moneyClose;
  if (!close || !close.at) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const figures = close.figures || {};
  const when = `${new Date(`${close.day}T00:00:00`).toLocaleDateString('en-PH', {
    dateStyle: 'medium',
  })}, ${new Date(close.at).toLocaleTimeString('en-PH', { timeStyle: 'short' })}`;
  const item = (label, value) =>
    `<div class="money-close-item"><span class="money-close-label">${label}</span><span class="money-close-value">${value}</span></div>`;
  box.innerHTML = `
    <div class="money-close-head">
      <span class="money-close-title">Today's close</span>
      <span class="money-close-sub">Ended ${esc(when)}</span>
    </div>
    <div class="money-close-grid">
      ${item('Store profit', figures.profitKnown === false ? '—' : peso(figures.profit))}
      ${item('Money taken', peso(figures.takings))}
      ${item('Utang collected', peso(figures.collected))}
      ${item('Still owed', peso(figures.owed))}
      ${item('GCash cash in', peso(figures.gcashIn))}
      ${item('GCash cash out', peso(figures.gcashOut))}
      ${item('GCash fee', peso(figures.gcashFee))}
      ${item('Left in GCash', peso(figures.gcashLeft))}
      ${item('Money out', peso(figures.moneyOut))}
      ${item('Counter now', peso(figures.counter))}
      ${item('Money on hand', peso(figures.onHand))}
    </div>`;
  box.hidden = false;
}

$('#moneyEndBtn').addEventListener('click', async () => {
  const button = $('#moneyEndBtn');
  button.disabled = true;
  try {
    const day = localIsoDate(new Date());
    const bounds = dayBounds(day);
    const [sales, payments, gcashTotals, gcashFund, overview, credit] = await Promise.all([
      window.api.salesBetween(bounds.from, bounds.to),
      window.api.creditPayments(5000),
      window.api.gcashTotals(bounds.from, bounds.to),
      window.api.getGcashFund(day),
      window.api.moneyOverview(bounds.from, bounds.to),
      window.api.listCredit(),
    ]);
    const figures = dayFigures({ sales, payments, gcashTotals, gcashFund, overview, credit });
    const ok = await confirmBox(
      'End today?',
      `Money taken ${peso(figures.takings)}, profit ${
        figures.profitKnown ? peso(figures.profit) : '—'
      }, utang still owed ${peso(figures.owed)}, ${peso(figures.gcashLeft)} left in GCash, ${peso(
        figures.onHand
      )} on hand. This keeps today's close beside the money.${
        state.moneyClose ? ' Pressing it again replaces the close saved today.' : ''
      }`,
      'Yes, end today'
    );
    if (!ok) return;
    state.moneyClose = await window.api.closeDay({ day, figures });
    await loadMoney();
    beep('done');
    toast(`Today's close saved — ${peso(figures.onHand)} on hand.`, { duration: 7000 });
  } catch (err) {
    beep('bad');
    toast(err.message || 'Today could not be counted.', { error: true, duration: 7000 });
  } finally {
    button.disabled = false;
  }
});

/* ------------------------------------------------------------------ load */
// Load bought on Shopee and sold to a client is its own job, so it has its own
// screen: what it cost, what the client paid, and the profit between them. Its
// profit is money the shop keeps — the GCash screen shows it for the day and the
// counter on the Money screen counts it in — but the records themselves live
// here, where they are typed.
function loadProfitText(profit) {
  return profit < 0 ? `loss of ${peso(Math.abs(profit))}` : `profit of ${peso(profit)}`;
}

function renderLoad() {
  const totals = state.loadTotals || { count: 0, cost: 0, sales: 0, profit: 0 };
  $('#loadProfitToday').textContent = peso(totals.profit);
  $('#loadCountToday').textContent = String(totals.count || 0);
  $('#loadCostToday').textContent = peso(totals.cost);
  $('#loadSalesToday').textContent = peso(totals.sales);

  const list = $('#loadList');
  if (!state.loads.length) {
    list.innerHTML = `<div class="empty-state"><span class="big">📲</span>No load recorded yet.<br />Type what you paid in Shopee and what the client paid — the profit is worked out for you.</div>`;
    return;
  }
  list.innerHTML = state.loads
    .map((row) => {
      const loss = row.profit < 0;
      return `
      <div class="load-row ${loss ? 'is-loss' : ''}" data-id="${esc(row.id)}">
        <div class="load-when">${moneyWhen(row.at)}</div>
        <div class="load-note">${esc(row.note || '')}</div>
        <div class="load-money">
          <div class="load-detail">Shopee ${peso(row.shopee)} · client ${peso(row.client)}</div>
          <div class="load-profit-value">${loss ? '−' : '+'}${peso(
        Math.abs(row.profit)
      )} ${loss ? 'loss' : 'profit'}</div>
        </div>
        <div class="load-actions">
          <button
            type="button"
            class="btn btn-ghost btn-sm btn-danger"
            data-act="delete"
            aria-label="Delete this load sold for ${peso(row.client)}"
          >✕ Delete</button>
        </div>
      </div>`;
    })
    .join('');
}

// The profit is shown while the two amounts are still being typed, so a typo is
// seen before it is saved. A client who paid less than Shopee was paid is a
// loss, and is shown as one.
function updateLoadPreview() {
  const shopee = Math.max(0, Number($('#loadShopee').value) || 0);
  const client = Math.max(0, Number($('#loadClient').value) || 0);
  const profit = moneyRound(client - shopee);
  const box = $('#loadPreview');
  box.textContent = `Profit: ${peso(profit)}`;
  box.classList.toggle('is-loss', profit < 0);
}

['#loadShopee', '#loadClient'].forEach((selector) => {
  $(selector).addEventListener('input', updateLoadPreview);
});

async function loadLoads() {
  try {
    const bounds = dayBounds(localIsoDate(new Date()));
    const [rows, totals] = await Promise.all([
      window.api.listLoads(500),
      window.api.loadTotals(bounds.from, bounds.to),
    ]);
    state.loads = rows || [];
    state.loadTotals = totals || null;
    renderLoad();
    updateLoadPreview();
  } catch (err) {
    toast(err.message || 'The load records could not be read.', { error: true, duration: 7000 });
  }
}

$('#loadForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const save = $('#loadForm button[type="submit"]');
  save.disabled = true;
  try {
    const record = await window.api.createLoad({
      shopee: $('#loadShopee').value,
      client: $('#loadClient').value,
      note: $('#loadNote').value,
    });
    state.loads.unshift(record);
    $('#loadShopee').value = '';
    $('#loadClient').value = '';
    $('#loadNote').value = '';
    await loadLoads();
    beep('done');
    toast(`Load saved — ${loadProfitText(record.profit)}.`);
    $('#loadShopee').focus();
  } catch (err) {
    beep('bad');
    toast(err.message || 'The load could not be saved.', { error: true, duration: 7000 });
  } finally {
    save.disabled = false;
  }
});

$('#loadList').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-act="delete"]');
  if (!button) return;
  const row = button.closest('.load-row');
  const record = row && state.loads.find((r) => r.id === row.dataset.id);
  if (!record) return;
  const ok = await confirmBox(
    'Delete this load?',
    `A load sold for ${peso(record.client)} (paid ${peso(
      record.shopee
    )} in Shopee) will be removed, and its ${loadProfitText(
      record.profit
    )} will no longer be counted. This cannot be undone.`,
    'Yes, delete'
  );
  if (!ok) return;
  const allowed = await guardPin(
    'PIN to delete a load',
    `Load sold for ${peso(record.client)}, paid ${peso(record.shopee)} in Shopee.`
  );
  if (!allowed) return;
  try {
    await window.api.deleteLoad(record.id);
    state.loads = state.loads.filter((r) => r.id !== record.id);
    await loadLoads();
    toast(`Deleted the load sold for ${peso(record.client)}.`);
  } catch (err) {
    toast(err.message || 'That load could not be deleted.', { error: true, duration: 7000 });
  }
});

// The GCash card says how much load made that day; pressing it opens the Load
// tab, where the records are.
$('#gcashLoadChip').addEventListener('click', () => showScreen('load'));

$('#moneyTypes').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-type]');
  if (!button) return;
  moneyType = button.dataset.type;
  $$('#moneyTypes .gcash-chip').forEach((chip) => chip.classList.toggle('active', chip === button));
  $('#moneyAmount').focus();
});

$('#moneySourceCards').addEventListener('click', (event) => {
  const card = event.target.closest('button[data-source]');
  if (!card) return;
  $('#moneySource').value = card.dataset.source;
  $('#moneyAmount').focus();
});

$('#moneyForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const save = $('#moneyForm button[type="submit"]');
  save.disabled = true;
  try {
    const record = await window.api.createMoney({
      type: moneyType,
      source: $('#moneySource').value,
      amount: $('#moneyAmount').value,
      note: $('#moneyNote').value,
    });
    $('#moneyAmount').value = '';
    $('#moneyNote').value = '';
    await loadMoney();
    beep('done');
    toast(
      `${record.type === 'out' ? 'Money out' : 'Money in'} of ${peso(record.amount)} saved for ${
        record.source
      }.`
    );
    $('#moneyAmount').focus();
  } catch (err) {
    beep('bad');
    toast(err.message || 'The money entry could not be saved.', { error: true, duration: 7000 });
  } finally {
    save.disabled = false;
  }
});

$('#moneyList').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-act="count"]');
  if (!button) return;
  const row = button.closest('.money-row');
  const record = row && state.money.find((r) => r.id === row.dataset.id);
  if (!record) return;
  moneyCountId = record.id;
  $('#moneyCountNote').textContent = `The ${peso(record.amount)} typed as "${
    record.source
  }" money in is left out of the total, because the counter already holds that cash. If it is really kept somewhere else, type that pot here and it counts again — or press Cancel and delete the row instead.`;
  $('#moneyCountSource').value = '';
  openModal('modal-money-count');
  setTimeout(() => $('#moneyCountSource').focus(), 30);
});

$('#moneyCountForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const save = $('#moneyCountForm button[type="submit"]');
  save.disabled = true;
  try {
    const record = await window.api.recountMoney(moneyCountId, $('#moneyCountSource').value);
    closeModal('modal-money-count');
    moneyCountId = null;
    await loadMoney();
    beep('done');
    toast(`Counted ${peso(record.amount)} under ${record.source}.`, { duration: 7000 });
  } catch (err) {
    beep('bad');
    toast(errText(err), { error: true, duration: 7000 });
  } finally {
    save.disabled = false;
  }
});

$('#moneyList').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-act="delete"]');
  if (!button) return;
  const row = button.closest('.money-row');
  const record = row && state.money.find((r) => r.id === row.dataset.id);
  if (!record) return;
  const moneyIn = record.type !== 'out';
  const ok = await confirmBox(
    'Delete this money entry?',
    `${moneyIn ? 'Money in' : 'Money out'} of ${peso(record.amount)} for ${
      record.source
    } will be removed, and that source's balance will change. This cannot be undone.`,
    'Yes, delete'
  );
  if (!ok) return;
  const allowed = await guardPin(
    'PIN to delete a money entry',
    `${moneyIn ? 'Money in' : 'Money out'} of ${peso(record.amount)} for ${record.source}.`
  );
  if (!allowed) return;
  try {
    await window.api.deleteMoney(record.id);
    state.money = state.money.filter((r) => r.id !== record.id);
    await loadMoney();
    toast(`Deleted the money ${moneyIn ? 'in' : 'out'} of ${peso(record.amount)}.`);
  } catch (err) {
    toast(err.message || 'That money entry could not be deleted.', { error: true, duration: 7000 });
  }
});

/* --------------------------------------------------------------- settings */
// Says in plain words whether the app is copying itself, and when it last did.
// It reads the boxes above it, so switching the box changes the sentence at once.
function autoBackupNote() {
  const el = $('#autoBackupNote');
  if (!$('#sAutoBackup').checked) {
    el.textContent = 'Automatic backups are off. Only the copies you make with “Back up now” are kept.';
    return;
  }
  const keep = Math.min(30, Math.max(1, Math.round(Number($('#sBackupKeep').value) || 7)));
  const day = state.settings.backupLast
    ? new Date(`${state.settings.backupLast}T00:00:00`).toLocaleDateString('en-PH', { dateStyle: 'long' })
    : '';
  const when = day
    ? `The last automatic copy was made on ${day}.`
    : 'The first automatic copy is made when you save this, or the next time the app is opened.';
  el.textContent = `${when} The newest ${keep} of them are kept — older automatic copies are deleted, but the ones you made yourself are never touched.`;
}

$('#sAutoBackup').addEventListener('change', autoBackupNote);
$('#sBackupKeep').addEventListener('input', autoBackupNote);

$('#settingsBtn').addEventListener('click', async () => {
  $('#sStoreName').value = state.settings.storeName;
  $('#sLowStock').value = state.settings.lowStock;
  $('#sAutoBackup').checked = !!state.settings.autoBackup;
  $('#sBackupKeep').value = state.settings.backupKeep;
  $('#sVoidPin').value = '';
  $('#sVoidPinOff').checked = false;
  autoBackupNote();
  let pin = { set: false };
  try {
    pin = await window.api.voidPinStatus();
  } catch (err) {
    pin = { set: false };
  }
  $('#pinNote').textContent = pin.set
    ? 'A PIN is set: it is asked for before a sale is voided or a record is deleted. Type a new one to change it.'
    : 'No PIN yet, so anyone at the counter can void a sale or delete a record. Type 4 to 8 digits and press Save to set one.';
  openModal('modal-settings');
  setTimeout(() => $('#sStoreName').focus(), 30);
});

$('#settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  // The PIN is saved with the same Save button, so one trip to Settings is all
  // it takes. An empty box keeps whatever is stored.
  const newPin = $('#sVoidPin').value.trim();
  const removePin = $('#sVoidPinOff').checked;
  if (newPin && removePin) {
    beep('bad');
    toast('Type a new PIN or tick Remove the PIN — not both.', { error: true });
    return;
  }
  if (newPin && !/^\d{4,8}$/.test(newPin)) {
    beep('bad');
    toast('The PIN must be 4 to 8 digits.', { error: true });
    $('#sVoidPin').focus();
    return;
  }
  try {
    if (newPin) await window.api.setVoidPin(newPin);
    else if (removePin) await window.api.setVoidPin('');
  } catch (err) {
    beep('bad');
    toast(errText(err), { error: true, duration: 7000 });
    return;
  }
  const pinChanged = !!(newPin || removePin);
  state.settings = await window.api.saveSettings({
    storeName: $('#sStoreName').value,
    lowStock: $('#sLowStock').value,
    autoBackup: $('#sAutoBackup').checked,
    backupKeep: $('#sBackupKeep').value,
  });
  $('#storeName').textContent = state.settings.storeName;
  closeModal('modal-settings');
  renderInventory();
  toast(pinChanged ? 'Settings saved, and the PIN with them.' : 'Settings saved.');
});

$('#muteBtn').addEventListener('click', () => {
  const muted = localStorage.getItem('pos-muted') === '1';
  localStorage.setItem('pos-muted', muted ? '0' : '1');
  $('#muteBtn').textContent = muted ? '🔊' : '🔇';
  toast(muted ? 'Beep sounds are on.' : 'Beep sounds are off.');
});

/* --------------------------------------------------------------- updates */
function updStatus(message, kind) {
  const el = $('#updStatus');
  if (!message) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.textContent = message;
  el.classList.toggle('is-error', kind === 'error');
  el.classList.toggle('is-ok', kind === 'ok');
}

// Each updater event becomes one plain sentence and one obvious next step.
window.api.onUpdateStatus(({ status, data }) => {
  const check = $('#updCheckBtn');
  const download = $('#updDownloadBtn');
  const install = $('#updInstallBtn');
  const progress = $('#updProgress');

  if (status === 'checking') {
    check.disabled = true;
    updStatus('Looking for a newer version…');
  } else if (status === 'available') {
    check.disabled = false;
    check.hidden = true;
    download.hidden = false;
    updStatus(`Version ${data.version} is ready to download.`, 'ok');
  } else if (status === 'not-available') {
    check.disabled = false;
    updStatus('You already have the newest version.', 'ok');
  } else if (status === 'downloading') {
    const percent = Math.max(0, Math.min(100, Math.round(data.percent || 0)));
    progress.hidden = false;
    $('#updFill').style.width = `${percent}%`;
    $('#updPercent').textContent = `${percent}%`;
    updStatus('Downloading the update…');
  } else if (status === 'downloaded') {
    progress.hidden = true;
    check.hidden = true;
    download.hidden = true;
    install.hidden = false;
    updStatus(`Version ${data.version} is ready. Press “Close and install”.`, 'ok');
    beep('done');
  } else if (status === 'error') {
    progress.hidden = true;
    check.hidden = false;
    check.disabled = false;
    download.hidden = true;
    install.hidden = true;
    updStatus(data, 'error');
  }
});

$('#updCheckBtn').addEventListener('click', () => window.api.checkForUpdates());
$('#updDownloadBtn').addEventListener('click', () => window.api.downloadUpdate());
$('#updInstallBtn').addEventListener('click', () => window.api.installUpdate());

/* --------------------------------------------------------------- backup */
function backupStatus(message, kind) {
  const el = $('#backupStatus');
  if (!message) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.textContent = message;
  el.classList.toggle('is-error', kind === 'error');
  el.classList.toggle('is-ok', kind === 'ok');
}

function sizeText(bytes) {
  const kb = (Number(bytes) || 0) / 1024;
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(kb))} KB`;
}

$('#backupBtn').addEventListener('click', async () => {
  const button = $('#backupBtn');
  button.disabled = true;
  backupStatus('Making a copy of your database and pictures…');
  try {
    const result = await window.api.backupDatabase();
    const lines = [`Database (${sizeText(result.size)}): ${result.file}`];
    if (result.picturesZip) {
      lines.push(`Pictures — ${result.pictures} linked to items (${sizeText(result.picturesSize)}): ${result.picturesZip}`);
    } else {
      lines.push('Pictures: none are linked to an item yet, so no zip was made.');
    }
    if (result.missing) {
      lines.push(`${result.missing} linked picture(s) are missing on this computer and were left out.`);
    }
    $('#backupFolderBtn').hidden = false;
    backupStatus(lines.join('\n'), 'ok');
    beep('done');
    toast('Backup saved.');
  } catch (err) {
    backupStatus(`The backup could not be made: ${errText(err)}`, 'error');
    beep('bad');
  } finally {
    button.disabled = false;
  }
});

$('#backupFolderBtn').addEventListener('click', () => window.api.openBackupFolder());

// Restoring replaces everything, so it asks first and names what will go. The
// conversation with the file picker happens in the main process, which is also
// where the current data is copied aside before anything is overwritten.
$('#restoreBtn').addEventListener('click', async () => {
  const ok = await confirmBox(
    'Restore a backup?',
    'The products, sales and pictures in this app are replaced by the backup you choose. What is here now is copied into the Backups folder first, so it can be put back.',
    'Yes, choose the file'
  );
  if (!ok) return;

  const button = $('#restoreBtn');
  button.disabled = true;
  backupStatus('Choose the database from the backup, and its pictures zip if you have it…');
  try {
    const result = await window.api.restoreBackup();
    if (!result || result.canceled) {
      backupStatus('');
      return;
    }

    // The restored copy is the truth now: the basket may hold items that no
    // longer exist, so it is emptied before everything is read back.
    state.cart = [];
    await init();
    renderInventory();
    renderHistory();

    const lines = [
      `Restored ${result.products} product(s) and ${result.sales} sale(s) from ${result.file}`,
    ];
    if (result.pictures) {
      lines.push(
        `Pictures: ${result.pictures.saved} restored${
          result.pictures.skipped ? `, ${result.pictures.skipped} file(s) skipped` : ''
        }.`
      );
    } else {
      lines.push('Pictures: none chosen, so the pictures already here were kept.');
    }
    if (result.safety) lines.push(`Before the restore, saved here: ${result.safety}`);
    backupStatus(lines.join('\n'), 'ok');
    beep('done');
    toast('Backup restored.');
  } catch (err) {
    backupStatus(`The backup could not be restored: ${errText(err)}`, 'error');
    beep('bad');
  } finally {
    button.disabled = false;
  }
});

/* ---------------------------------------------------------------- window */
/* --------------------------------------------------------------- reports */
// Everything down to the "reports screen" line is pure: it takes sales and
// products and returns data plus a complete printable document, with no DOM.

const localIsoDate = (date) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
const endOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);

function presetRange(preset) {
  const now = new Date();
  if (preset === 'yesterday') {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return { from: startOfDay(day), to: endOfDay(day) };
  }
  if (preset === 'week') {
    return {
      from: startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)),
      to: endOfDay(now),
    };
  }
  if (preset === 'lastmonth') {
    return {
      from: startOfDay(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      to: endOfDay(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
  }
  if (preset === 'month') {
    return {
      from: startOfDay(new Date(now.getFullYear(), now.getMonth(), 1)),
      to: endOfDay(now),
    };
  }
  return { from: startOfDay(now), to: endOfDay(now) };
}

function hourLabel(hour) {
  const suffix = hour < 12 ? 'am' : 'pm';
  const shown = hour % 12 === 0 ? 12 : hour % 12;
  return `${shown} ${suffix}`;
}

function aggregateReport(sales, products, from, to) {
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const all = Array.isArray(sales) ? sales : [];
  const live = all.filter((sale) => !sale.voided);

  const totals = { count: live.length, revenue: 0, items: 0, profit: 0, priced: 0 };
  const byProduct = new Map();
  const byHour = Array.from({ length: 24 }, () => ({ count: 0, revenue: 0 }));
  const byDay = new Map();

  for (const sale of live) {
    const profit = saleHasCost(sale) ? saleProfit(sale) : null;
    // A sale charged to a name counts only what was paid at the counter; the
    // rest is utang, and is added to the report when it is collected.
    totals.revenue += saleCash(sale);
    totals.items += sale.count || 0;
    if (profit !== null) {
      totals.profit += profit;
      totals.priced += 1;
    }

    const when = new Date(sale.at);
    const dayKey = localIsoDate(when);
    const day = byDay.get(dayKey) || { count: 0, revenue: 0, profit: 0 };
    day.count += 1;
    day.revenue += saleCash(sale);
    if (profit !== null) day.profit += profit;
    byDay.set(dayKey, day);

    const hour = byHour[when.getHours()];
    hour.count += 1;
    hour.revenue += saleCash(sale);

    for (const line of sale.items || []) {
      const qty = Number(line.qty) || 0;
      const entry = byProduct.get(line.id) || {
        id: line.id,
        name: line.name || 'Unknown item',
        qty: 0,
        revenue: 0,
        cost: 0,
        known: false,
      };
      entry.qty += qty;
      entry.revenue += lineTotal(line);
      const paid = lineCost(line);
      if (paid > 0) {
        entry.cost += paid * qty;
        entry.known = true;
      }
      byProduct.set(line.id, entry);
    }
  }

  const best = [...byProduct.values()]
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
    .slice(0, 15);

  // Items that still have stock and did not move at all in this range: that is
  // money asleep on the shelf.
  const slow = (Array.isArray(products) ? products : [])
    .filter((p) => !p.hidden && (Number(p.stock) || 0) > 0 && !byProduct.has(p.id))
    .map((p) => ({
      name: p.name,
      stock: Number(p.stock) || 0,
      value: round2((Number(p.stock) || 0) * (Number(p.price) || 0)),
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 15);

  const days = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const last = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  while (cursor <= last) {
    const key = localIsoDate(cursor);
    const got = byDay.get(key);
    days.push({
      key,
      count: got ? got.count : 0,
      revenue: round2(got ? got.revenue : 0),
      profit: round2(got ? got.profit : 0),
    });
    cursor.setDate(cursor.getDate() + 1);
  }

  const busiest = byHour.reduce((bestIndex, hour, index) =>
    hour.count > byHour[bestIndex].count ? index : bestIndex, 0);

  return {
    totals: {
      count: totals.count,
      revenue: round2(totals.revenue),
      items: totals.items,
      profit: round2(totals.profit),
      voided: all.length - live.length,
    },
    hasCost: totals.priced > 0,
    average: totals.count ? round2(totals.revenue / totals.count) : 0,
    best,
    slow,
    byHour,
    days,
    busiest,
  };
}

// One document, used twice: shown in the frame on screen, and handed to the PDF
// printer unchanged. It carries its own styles so the paper never depends on the
// app's dark theme.
// One document, used twice: shown in the frame on screen, and handed to the PDF
// printer unchanged. It carries its own styles, so the paper looks the same
// whether or not the shop has a connection when it is made.
//
// The sheet is laid out like the store's own tally book: the shop name set in a
// book serif, the money taken printed on the amber price-board strip, and the
// tables ruled in pine ink with tabular figures, so the columns line up the way
// they would in a written ledger.
// One document, used twice: shown in the frame on screen, and handed to the PDF
// printer unchanged. It carries its own styles, so the paper looks the same
// whether or not the shop has a connection when it is made.
//
// The sheet is laid out like the store's own tally book: the shop name set in a
// book serif, the money taken printed on the amber price-board strip, and the
// tables ruled in pine ink with tabular figures, so the columns line up the way
// they would in a written ledger.
function reportHtml({ from, to, data, storeName }) {
  const sameDay = localIsoDate(from) === localIsoDate(to);
  const rangeText = sameDay
    ? 'Sales on ' + from.toLocaleDateString('en-PH', { dateStyle: 'long' })
    : 'Sales from ' + `${from.toLocaleDateString('en-PH', { dateStyle: 'medium' })} to ${to.toLocaleDateString('en-PH', {
        dateStyle: 'medium',
      })}`;
  const generated = new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
  const dash = '<span class="dash">—</span>';
  const rule = '<span class="rule"></span>';

  const bestRows = data.best.length
    ? data.best
        .map(
          (item, index) => `
      <tr>
        <td class="rank">${index + 1}</td>
        <td>${esc(item.name)}</td>
        <td class="num">${item.qty}</td>
        <td class="num">${peso(item.revenue)}</td>
        <td class="num">${item.known ? peso(item.revenue - item.cost) : dash}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="none">Nothing was sold in this range.</td></tr>';

  const slowRows = data.slow.length
    ? data.slow
        .map(
          (item) => `
      <tr>
        <td>${esc(item.name)}</td>
        <td class="num">${item.stock}</td>
        <td class="num">${peso(item.value)}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="3" class="none">Everything with stock sold at least once.</td></tr>';

  const peak = data.byHour.reduce((max, hour) => Math.max(max, hour.revenue), 0) || 1;
  const hourRows = data.byHour
    .map((hour, index) =>
      hour.count
        ? `
      <tr>
        <td class="hour">${hourLabel(index)}</td>
        <td class="bar-cell"><span class="track"><span class="bar" style="width:${Math.max(2, Math.round((hour.revenue / peak) * 100))}%"></span></span></td>
        <td class="num">${hour.count}</td>
        <td class="num">${peso(hour.revenue)}</td>
      </tr>`
        : ''
    )
    .join('');

  const dayRows = data.days
    .map((day) => {
      const label = new Date(`${day.key}T00:00:00`).toLocaleDateString('en-PH', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      });
      return `
      <tr>
        <td>${esc(label)}</td>
        <td class="num">${day.count}</td>
        <td class="num">${peso(day.revenue)}</td>
        <td class="num">${data.hasCost ? peso(day.profit) : dash}</td>
      </tr>`;
    })
    .join('');

  const voidLine = data.totals.voided
    ? `${data.totals.voided} voided ${data.totals.voided === 1 ? 'sale' : 'sales'} left out`
    : 'No voided sales';
  const average = data.totals.count
    ? `about ${peso(data.average)} a sale`
    : 'nothing sold in this range';
  const profitNote = data.hasCost ? 'after what you paid' : 'no original prices yet';
  // Utang is added as it is collected, never when the sale is charged.
  const utangPaid = Math.round((data.creditPaid || 0) * 100) / 100;
  const taken = Math.round((data.totals.revenue + utangPaid) * 100) / 100;
  const busiest =
    data.byHour[data.busiest] && data.byHour[data.busiest].count
      ? `<span class="sub">Busiest at ${hourLabel(data.busiest)}</span>`
      : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(storeName)} sales report</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px 22px;
    font-family: "Segoe UI", system-ui, Arial, sans-serif;
    font-size: 10pt;
    line-height: 1.45;
    color: #14211f;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  h1, h2 { margin: 0; font-family: Georgia, "Times New Roman", serif; font-weight: 400; }

  .masthead { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; }
  .shop-name { font-size: 22pt; line-height: 1.05; letter-spacing: -0.015em; }
  .shop-line { margin: 4px 0 0; font-size: 10.5pt; color: #4a5c58; }
  .made { margin: 0; font-size: 8.5pt; line-height: 1.5; color: #6b7b78; text-align: right; white-space: nowrap; }

  /* The price-board strip from the app's own header: the one loud thing here. */
  .till {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    margin-top: 14px;
    padding: 10px 16px;
    background: #ffc24b;
    border-radius: 3px;
  }
  .till-taken { display: flex; flex-direction: column; }
  .till-label { font-size: 8.5pt; color: #6b4a00; }
  .till-money { font-size: 22pt; font-weight: 700; line-height: 1.05; color: #241a00; font-variant-numeric: tabular-nums; }
  .till-average { font-size: 8.5pt; color: #6b4a00; }
  .till-facts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 24px; margin: 0; }
  .till-facts div { text-align: right; }
  .till-facts dt { font-size: 8.5pt; color: #6b4a00; }
  .till-facts dd { margin: 0; font-size: 13pt; font-weight: 700; line-height: 1.2; color: #241a00; font-variant-numeric: tabular-nums; }
  .fact-note { display: block; font-size: 8pt; font-weight: 400; color: #6b4a00; }

  h2 { display: flex; align-items: center; gap: 10px; margin: 22px 0 4px; font-size: 12.5pt; break-after: avoid; }
  h2 .sub { font-family: "Segoe UI", Arial, sans-serif; font-size: 8.5pt; color: #6b7b78; }
  .rule { flex: 1; height: 1px; background: #c3d1ce; }

  table { width: 100%; border-collapse: collapse; }
  thead th {
    padding: 4px 6px;
    font-size: 8.5pt;
    font-weight: 600;
    color: #4a5c58;
    text-align: left;
    border-bottom: 1.2px solid #0c2b29;
  }
  tbody td { padding: 5px 6px; border-bottom: 1px solid #e6eceb; }
  tbody tr:last-child td { border-bottom: 0; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  th.rank, td.rank { width: 24px; text-align: right; color: #93a29f; font-variant-numeric: tabular-nums; }
  tr { break-inside: avoid; }
  .none { padding: 8px 6px; color: #6b7b78; }
  .dash { color: #a9b6b3; }
  .hour { width: 58px; color: #4a5c58; font-variant-numeric: tabular-nums; }
  .bar-cell { width: 46%; }
  .track { display: block; height: 9px; background: #eef3f2; border-radius: 2px; }
  .bar { display: block; height: 9px; background: #0e8f5a; border-radius: 2px; }

  .foot { margin: 22px 0 0; padding-top: 8px; border-top: 1px solid #c3d1ce; font-size: 8pt; color: #6b7b78; }
</style>
</head>
<body>
  <header class="masthead">
    <div>
      <h1 class="shop-name">${esc(storeName)}</h1>
      <p class="shop-line">${esc(rangeText)}</p>
    </div>
    <p class="made">Made ${esc(generated)}<br />${esc(voidLine)}</p>
  </header>

  <section class="till">
    <div class="till-taken">
      <span class="till-label">Money taken</span>
      <span class="till-money">${peso(taken)}</span>
      <span class="till-average">${esc(average)}</span>
    </div>
    <dl class="till-facts">
      <div><dt>Sales</dt><dd>${data.totals.count}</dd></div>
      <div><dt>Items sold</dt><dd>${data.totals.items}</dd></div>
      <div><dt>Money for change</dt><dd>${peso(data.moneyForChange || 0)}</dd></div>
      ${
        utangPaid > 0
          ? `<div><dt>Utang paid</dt><dd>${peso(utangPaid)}</dd></div>`
          : ''
      }
      <div><dt>Profit</dt><dd>${data.hasCost ? peso(data.totals.profit) : dash}<span class="fact-note">${esc(profitNote)}</span></dd></div>
    </dl>
  </section>

  <h2>Best sellers${rule}</h2>
  <table>
    <thead><tr><th class="rank">#</th><th>Item</th><th class="num">Sold</th><th class="num">Sales</th><th class="num">Profit</th></tr></thead>
    <tbody>${bestRows}</tbody>
  </table>

  <h2>Still on the shelf${rule}</h2>
  <table>
    <thead><tr><th>Item</th><th class="num">In stock</th><th class="num">Shelf value</th></tr></thead>
    <tbody>${slowRows}</tbody>
  </table>

  ${
    hourRows
      ? `<h2>Sales by hour${busiest}${rule}</h2>
  <table>
    <thead><tr><th>Hour</th><th></th><th class="num">Sales</th><th class="num">Money</th></tr></thead>
    <tbody>${hourRows}</tbody>
  </table>`
      : ''
  }

  ${
    data.days.length > 1
      ? `<h2>Day by day${rule}</h2>
  <table>
    <thead><tr><th>Day</th><th class="num">Sales</th><th class="num">Money</th><th class="num">Profit</th></tr></thead>
    <tbody>${dayRows}</tbody>
  </table>`
      : ''
  }

  <p class="foot">Made by Sari-Sari POS from the sales recorded in this app. Voided sales are kept out of every figure above. A sale charged to a name (utang) counts only what was paid at the counter; the rest is added when it is collected, and the Utang screen lists who still owes what.</p>
</body>
</html>`;
}

/* ----------------------------------------------------------------- utang */
// A sale charged to a name. The items leave the shelf at once, the customer pays
// what they can, and the rest waits here: nothing unpaid is ever counted as
// money taken, a part payment adds to the day's takings on the day it is handed
// over, and this screen is the list of who still owes what, oldest first.
const creditFilter = { text: '' };

function creditByDay() {
  const byDay = new Map();
  for (const payment of state.creditPayments || []) {
    const key = dayKey(payment.at);
    const before = byDay.get(key) || 0;
    byDay.set(key, Math.round((before + (Number(payment.amount) || 0)) * 100) / 100);
  }
  return byDay;
}

function creditCollectedToday() {
  return creditByDay().get(dayKey(new Date().toISOString())) || 0;
}

// Only what is still owed: a name whose utang is settled leaves this list, so
// what is left is exactly what has to be collected.
function outstandingCredit() {
  return (state.credit || []).filter((row) => row.balance > 0.004);
}

function creditShown() {
  const q = creditFilter.text;
  return outstandingCredit().filter((row) => !q || row.customer.toLowerCase().includes(q));
}

// One block per name, and the names ordered by their oldest unpaid utang — the
// order the shop goes collecting in.
function creditPeople(rows) {
  const people = new Map();
  for (const row of rows) {
    const person = people.get(row.customer) || {
      name: row.customer,
      rows: [],
      owed: 0,
      oldest: row.at,
    };
    person.rows.push(row);
    person.owed = Math.round((person.owed + row.balance) * 100) / 100;
    if (row.at < person.oldest) person.oldest = row.at;
    people.set(row.customer, person);
  }
  return [...people.values()].sort(
    (a, b) => a.oldest.localeCompare(b.oldest) || a.name.localeCompare(b.name)
  );
}

function creditDayText(iso) {
  return new Date(iso).toLocaleDateString('en-PH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function renderCreditStats() {
  const rows = outstandingCredit();
  const owed = rows.reduce((sum, row) => sum + row.balance, 0);
  const people = new Set(rows.map((row) => row.customer));
  const oldest = rows.reduce((first, row) => (!first || row.at < first ? row.at : first), '');
  $('#creditOwed').textContent = peso(owed);
  $('#creditPeople').textContent = String(people.size);
  $('#creditToday').textContent = peso(creditCollectedToday());
  $('#creditOldest').textContent = oldest ? creditDayText(oldest) : '—';
}

function renderCredit() {
  if (!$('#creditList')) return;
  renderCreditStats();
  const rows = creditShown();
  $('#creditNote').textContent = creditFilter.text
    ? `${rows.length} utang from “${creditFilter.text}”`
    : rows.length
      ? 'Oldest name first'
      : '';
  const list = $('#creditList');
  if (!rows.length) {
    list.innerHTML = `<div class="empty-state"><span class="big">📒</span>${
      creditFilter.text
        ? 'No utang under that name.'
        : 'Nobody owes anything.<br />A sale charged to a customer lands here.'
    }</div>`;
    return;
  }
  list.innerHTML = creditPeople(rows)
    .map(
      (person) => `
      <div class="credit-person">
        <div class="credit-person-head">
          <div class="credit-name">${esc(person.name)}</div>
          <div class="credit-owed">${peso(person.owed)}<span class="credit-owed-note">still to collect</span></div>
        </div>
        <div class="credit-rows">
          ${person.rows
            .map(
              (row) => `
            <div class="credit-row">
              <span class="credit-when">${creditDayText(row.at)}${
                row.payments ? ` · ${row.payments} payment(s)` : ''
              }</span>
              <span class="credit-money">${peso(row.amount)}${
                row.paid > 0 ? `<span class="credit-paid">paid ${peso(row.paid)}</span>` : ''
              }</span>
              <span class="credit-left">${peso(row.balance)}</span>
              <button type="button" class="btn btn-sm btn-green" data-pay="${esc(row.id)}">💵 Pay</button>
            </div>`
            )
            .join('')}
        </div>
      </div>`
    )
    .join('');
}

async function loadCredit() {
  try {
    const [rows, payments] = await Promise.all([
      window.api.listCredit(),
      window.api.creditPayments(2000),
    ]);
    state.credit = rows || [];
    state.creditPayments = payments || [];
  } catch (err) {
    toast(errText(err), { error: true, duration: 7000 });
  }
  renderCredit();
  updateToday();
}

$('#creditSearch').addEventListener('input', () => {
  creditFilter.text = $('#creditSearch').value.trim().toLowerCase();
  renderCredit();
});

// Paying a debt: the box starts at what is still owed, so a customer clearing it
// is one Enter away; a smaller figure is recorded as a part payment.
let payingCredit = null;

function openCreditPay(id) {
  const row = (state.credit || []).find((entry) => entry.id === id);
  if (!row) return;
  payingCredit = row;
  $('#creditPayWho').textContent = `${row.customer} — utang from ${creditDayText(row.at)}.`;
  $('#creditPayOwed').textContent = peso(row.balance);
  $('#creditPayAmount').value = String(row.balance);
  $('#creditPayLeft').textContent = '';
  openModal('modal-credit-pay');
  setTimeout(() => {
    $('#creditPayAmount').focus();
    $('#creditPayAmount').select();
  }, 30);
}

$('#creditList').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-pay]');
  if (button) openCreditPay(button.dataset.pay);
});

$('#creditPayAmount').addEventListener('input', () => {
  if (!payingCredit) return;
  const giving = Math.max(0, Number($('#creditPayAmount').value) || 0);
  const left = Math.round((payingCredit.balance - giving) * 100) / 100;
  $('#creditPayLeft').textContent =
    left > 0 ? `${peso(left)} will still be owed` : 'This clears the utang';
});

$('#creditPayForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!payingCredit) return;
  const amount = Math.round((Number($('#creditPayAmount').value) || 0) * 100) / 100;
  if (!(amount > 0)) {
    $('#creditPayLeft').textContent = 'Type how much was paid.';
    return;
  }
  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await window.api.payCredit(payingCredit.id, amount);
    closeModal('modal-credit-pay');
    payingCredit = null;
    await loadCredit();
    renderHistory();
    // The money collected today belongs in today's takings and in the report.
    if ($('#repFrom').value && $('#repTo').value) renderReports();
    beep('done');
    toast(
      result.balance > 0
        ? `${result.customer} paid ${peso(result.amount)} — ${peso(result.balance)} still to pay.`
        : `${result.customer}'s utang is fully paid.`,
      { duration: 8000 }
    );
  } catch (err) {
    beep('bad');
    $('#creditPayLeft').textContent = errText(err);
  } finally {
    button.disabled = false;
  }
});

// The printable list: who still owes what, oldest first, in the same tally-book
// setting as the other reports.
function creditPdfHtml(rows, storeName, note) {
  const people = creditPeople(rows);
  const owed = Math.round(rows.reduce((sum, row) => sum + row.balance, 0) * 100) / 100;
  const generated = new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
  const groups = people.length
    ? people
        .map(
          (person) => `
    <tbody>
      <tr class="person">
        <td colspan="2"><b>${esc(person.name)}</b></td>
        <td class="num" colspan="3"><b>${peso(person.owed)}</b></td>
      </tr>
      ${person.rows
        .map(
          (row) => `
      <tr>
        <td class="when">${esc(creditDayText(row.at))}${
          row.payments ? ` · ${row.payments} payment(s)` : ''
        }</td>
        <td></td>
        <td class="num">${peso(row.amount)}</td>
        <td class="num">${row.paid > 0 ? peso(row.paid) : '—'}</td>
        <td class="num">${peso(row.balance)}</td>
      </tr>`
        )
        .join('')}
    </tbody>`
        )
        .join('')
    : '<tbody><tr><td colspan="5" class="none">Nobody owes anything.</td></tr></tbody>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(storeName)} utang</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px 22px; font-family: "Segoe UI", system-ui, Arial, sans-serif; font-size: 10pt; line-height: 1.45; color: #14211f; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  h1 { margin: 0; font-family: Georgia, "Times New Roman", serif; font-weight: 400; font-size: 22pt; line-height: 1.05; letter-spacing: -0.015em; }
  .masthead { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; }
  .shop-line { margin: 4px 0 0; font-size: 10.5pt; color: #4a5c58; }
  .made { margin: 0; font-size: 8.5pt; line-height: 1.5; color: #6b7b78; text-align: right; white-space: nowrap; }
  .strip { display: flex; align-items: center; justify-content: space-between; gap: 20px; margin-top: 14px; padding: 10px 16px; background: #ffc24b; border-radius: 3px; }
  .strip-label { font-size: 8.5pt; color: #6b4a00; }
  .strip-money { font-size: 20pt; font-weight: 700; line-height: 1.05; color: #241a00; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; margin-top: 18px; }
  thead th { padding: 4px 6px; font-size: 8.5pt; font-weight: 600; color: #4a5c58; text-align: left; border-bottom: 1.2px solid #0c2b29; }
  tbody td { padding: 5px 6px; border-bottom: 1px solid #e6eceb; }
  tbody tr:last-child td { border-bottom: 0; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .when { color: #4a5c58; font-variant-numeric: tabular-nums; }
  tr.person td { padding-top: 14px; border-bottom: 1.2px solid #0c2b29; font-family: Georgia, "Times New Roman", serif; font-size: 11.5pt; }
  tr { break-inside: avoid; }
  .none { padding: 8px 6px; color: #6b7b78; }
  .total { display: flex; justify-content: space-between; gap: 20px; margin-top: 18px; padding-top: 10px; border-top: 2px solid #0c2b29; font-family: Georgia, "Times New Roman", serif; font-size: 13pt; }
  .foot { margin: 18px 0 0; padding-top: 8px; border-top: 1px solid #c3d1ce; font-size: 8pt; color: #6b7b78; }
</style>
</head>
<body>
  <header class="masthead">
    <div>
      <h1>${esc(storeName)}</h1>
      <p class="shop-line">Utang — who still owes what, oldest first${
        note ? ' — ' + esc(note) : ''
      }</p>
    </div>
    <p class="made">Made ${esc(generated)}<br />${people.length} ${
      people.length === 1 ? 'name' : 'names'
    }</p>
  </header>

  <div class="strip">
    <span class="strip-label">Still to collect</span>
    <span class="strip-money">${peso(owed)}</span>
  </div>

  <table>
    <thead>
      <tr>
        <th>Customer</th>
        <th></th>
        <th class="num">Charged</th>
        <th class="num">Paid</th>
        <th class="num">Still owed</th>
      </tr>
    </thead>
    ${groups}
  </table>

  <div class="total"><span>Total to collect</span><span>${peso(owed)}</span></div>

  <p class="foot">All amounts in Philippine pesos. A name leaves this list once the utang is fully paid, and every part payment is listed against the utang it was made on.</p>
</body>
</html>`;
}

$('#creditPdfBtn').addEventListener('click', async () => {
  const rows = creditShown();
  if (!rows.length) {
    toast('There is no utang to put in the list.');
    return;
  }
  const note = creditFilter.text ? `matching “${creditFilter.text}”` : '';
  const button = $('#creditPdfBtn');
  button.disabled = true;
  try {
    const html = creditPdfHtml(rows, state.settings.storeName, note);
    const result = await window.api.saveReportPdf(
      html,
      `${state.settings.storeName} utang ${localIsoDate(new Date())}`
    );
    if (result && result.canceled) return;
    beep('done');
    toast(`PDF saved: ${result.file}`, { duration: 10000 });
  } catch (err) {
    beep('bad');
    toast(errText(err), { error: true, duration: 7000 });
  } finally {
    button.disabled = false;
  }
});

/* ------------------------------------------------------- reports screen */
/* ------------------------------------------------------- money for change */
// The float kept in the drawer to break big bills. It belongs to one day only:
// the figure is stored against today's date, so tomorrow starts at zero on its
// own without anyone having to clear yesterday's amount.
function renderChangeFund() {
  $('#changeFundAmount').textContent = peso(state.changeFund);
  $('#changeFundChip').title = state.changeFund
    ? `Money for change today: ${peso(state.changeFund)} — click to change it`
    : 'No money for change set today — click to set it';
}

async function loadChangeFund() {
  const day = localIsoDate(new Date());
  try {
    state.changeFund = Number(await window.api.getChangeFund(day)) || 0;
  } catch (err) {
    state.changeFund = 0;
  }
  state.fundDay = day;
  renderChangeFund();
}

function openChangeFund() {
  $('#fundAmount').value = state.changeFund ? state.changeFund : '';
  openModal('modal-fund');
  setTimeout(() => {
    $('#fundAmount').focus();
    $('#fundAmount').select();
  }, 30);
}

$('#changeFundChip').addEventListener('click', openChangeFund);

$('#fundForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const amount = Math.max(0, Math.round((Number($('#fundAmount').value) || 0) * 100) / 100);
  try {
    const saved = await window.api.setChangeFund(localIsoDate(new Date()), amount);
    state.changeFund = Number(saved && saved.amount) || 0;
    state.fundDay = (saved && saved.day) || localIsoDate(new Date());
    closeModal('modal-fund');
    renderChangeFund();
    toast(amount ? `Money for change today: ${peso(amount)}` : 'Money for change cleared.');
    renderReports(); // the report prints this figure, so keep it current
  } catch (err) {
    toast(errText(err), { error: true, duration: 7000 });
  }
});

// Midnight: a new day gets a fresh float, so the chip follows the calendar. The
// GCash float is left behind the same way: once the date turns, it is ₱0.00 and
// the screen says so without the amount being cleared by hand.
setInterval(() => {
  const today = localIsoDate(new Date());
  if (state.fundDay && state.fundDay !== today) loadChangeFund();
  // A new day starts with no GCash change and no figures of its own — unless a
  // past day is being looked at, which needs nothing refreshed.
  if (!gcashFilter.date && state.gcashFundDay && state.gcashFundDay !== today) {
    state.gcashFund = 0;
    state.gcashIn = 0;
    state.gcashOut = 0;
    state.gcashFee = 0;
    renderGcash();
    refreshGcash();
  }
}, 60 * 1000);

let reportToken = 0;

function reportInputs() {
  const from = new Date(`${$('#repFrom').value}T00:00:00`);
  const to = new Date(`${$('#repTo').value}T00:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  return { from: startOfDay(from), to: endOfDay(to) };
}

function setReportPreset(preset) {
  const range = presetRange(preset);
  $('#repFrom').value = localIsoDate(range.from);
  $('#repTo').value = localIsoDate(range.to);
  $$('.rep-chip').forEach((chip) => chip.classList.toggle('active', chip.dataset.preset === preset));
  renderReports();
}

// "1 sale", "5 sales", and the voided ones named only when there are some.
function describeSales(count, voided) {
  const sales = `${count} ${count === 1 ? 'sale' : 'sales'}`;
  return voided ? `${sales} · ${voided} voided left out` : sales;
}

async function renderReports() {
  const range = reportInputs();
  if (!range) {
    $('#repNote').textContent = 'Choose both dates.';
    return;
  }
  if (range.from > range.to) {
    $('#repNote').textContent = 'The \"from\" date is after the \"to\" date.';
    return;
  }

  const mine = ++reportToken;
  $('#repNote').textContent = 'Counting the sales…';
  try {
    const sales = (await window.api.salesBetween(range.from.toISOString(), range.to.toISOString())) || [];
    if (mine !== reportToken) return; // a newer range was asked for while this ran
    // The float is a per-day figure, so a range adds up the days it covers.
    const funds =
      (await window.api.changeFundBetween(localIsoDate(range.from), localIsoDate(range.to))) || [];
    if (mine !== reportToken) return;
    // Money collected on utang belongs to the day it was handed over, so it is
    // added to the range's takings and to the day it was paid on.
    const payments = (await window.api.creditPayments(5000)) || [];
    if (mine !== reportToken) return;
    const inRange = payments.filter(
      (row) => row.at >= range.from.toISOString() && row.at <= range.to.toISOString()
    );
    const payByDay = new Map();
    for (const row of inRange) {
      const key = dayKey(row.at);
      payByDay.set(key, (payByDay.get(key) || 0) + (Number(row.amount) || 0));
    }
    const data = aggregateReport(sales, state.products, range.from, range.to);
    data.moneyForChange = funds.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
    data.creditPaid =
      Math.round(inRange.reduce((sum, row) => sum + (Number(row.amount) || 0), 0) * 100) / 100;
    data.days.forEach((day) => {
      const extra = payByDay.get(day.key) || 0;
      if (extra) day.revenue = Math.round((day.revenue + extra) * 100) / 100;
    });
    state.reportHtml = reportHtml({
      from: range.from,
      to: range.to,
      data,
      storeName: state.settings.storeName,
    });
    $('#reportFrame').srcdoc = state.reportHtml;
    $('#repNote').textContent = describeSales(sales.length, data.totals.voided);
  } catch (err) {
    $('#repNote').textContent = errText(err);
  }
}

$('#repPresets').addEventListener('click', (event) => {
  const chip = event.target.closest('.rep-chip');
  if (chip) setReportPreset(chip.dataset.preset);
});

['#repFrom', '#repTo'].forEach((selector) => {
  $(selector).addEventListener('change', () => {
    $$('.rep-chip').forEach((chip) => chip.classList.remove('active'));
    renderReports();
  });
});

// The PDF is made in the main process from the very same document shown in the
// frame, so the file and the screen can never disagree.
$('#repPdfBtn').addEventListener('click', async () => {
  if (!state.reportHtml) {
    toast('Open a report before saving it.');
    return;
  }
  const range = reportInputs();
  const name = range
    ? `Sari-Sari report ${localIsoDate(range.from)} to ${localIsoDate(range.to)}`
    : 'Sari-Sari report';
  const button = $('#repPdfBtn');
  button.disabled = true;
  try {
    const result = await window.api.saveReportPdf(state.reportHtml, name);
    if (result && result.canceled) return;
    beep('done');
    toast(`PDF saved: ${result.file}`, { duration: 10000 });
  } catch (err) {
    beep('bad');
    toast(errText(err), { error: true, duration: 7000 });
  } finally {
    button.disabled = false;
  }
});

// The window has no system title bar, so this ✕ in the header is the only
// way to close the app.
$('#closeBtn').addEventListener('click', () => window.api.closeWindow());

$('#confirmYes').addEventListener('click', () => settleConfirm(true));
$('#confirmNo').addEventListener('click', () => settleConfirm(false));

/* ------------------------------------------------------------- activation */
// The key screen is the only thing on offer until this copy is activated, so
// the keyboard shortcuts behind it are switched off while it is up.
function showActivation(status) {
  state.locked = true;
  $('#licenseMachineId').textContent = (status && status.machineId) || '—';
  $('#licenseScreen').hidden = false;
  $('#licenseKey').value = '';
  $('#licenseError').textContent = '';
  setTimeout(() => $('#licenseKey').focus(), 60);
}

// Keys are printed in capitals, so what is typed is shown in capitals too.
// main.js puts the dashes back whether or not they were typed.
$('#licenseKey').addEventListener('input', (event) => {
  const field = event.target;
  const caret = field.selectionStart;
  field.value = field.value.toUpperCase();
  field.setSelectionRange(caret, caret);
});

$('#licenseForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const key = $('#licenseKey').value.trim();
  const error = $('#licenseError');
  const button = $('#licenseBtn');

  if (!key) {
    error.textContent = 'Please type the license key that came with this copy.';
    $('#licenseKey').focus();
    return;
  }

  error.textContent = '';
  button.disabled = true;
  button.textContent = 'Checking…';

  try {
    const result = await window.api.activateLicense(key);
    if (result && result.valid) {
      state.locked = false;
      $('#licenseScreen').hidden = true;
      beep('done');
      await init();
      toast('Thank you — this copy is activated.', { duration: 6000 });
      return;
    }
    beep('bad');
    error.textContent = (result && result.message) || 'That license key could not be activated.';
  } catch (err) {
    error.textContent = errText(err);
  } finally {
    button.disabled = false;
    button.textContent = '🔓 Activate';
  }
});

/* ---------------------------------------------------------------- startup */
async function init() {
  state.settings = await window.api.getSettings();
  $('#storeName').textContent = state.settings.storeName;
  $('#muteBtn').textContent = localStorage.getItem('pos-muted') === '1' ? '🔇' : '🔊';

  state.products = (await window.api.listProducts()) || [];
  state.sales = (await window.api.listSales(500)) || [];
  state.gcash = (await window.api.listGcash(500)) || [];
  await loadChangeFund();
  await refreshGcash();
  await loadMoney();
  await loadLoads();
  await refreshHolds();
  await loadCredit();
  renderCart();
  updateToday();
  focusScanner();

  window.api
    .appVersion()
    .then((version) => {
      $('#updVersion').textContent = `You have version ${version}`;
    })
    .catch(() => {});

  if (!state.products.length) {
    setTimeout(
      () =>
        toast('Welcome! Start by adding your products in the Inventory tab.', {
          action: 'Add product',
          onAction: () => {
            showScreen('inventory');
            openProductForm();
          },
          duration: 12000,
        }),
      400
    );
  }
}

async function start() {
  const status = await window.api.licenseStatus().catch(() => ({ activated: false }));
  if (status && status.activated) {
    state.locked = false;
    $('#licenseScreen').hidden = true;
    await init();
    return;
  }
  showActivation(status);
}

start().catch((err) => {
  toast(err.message || 'The app could not start.', { error: true, duration: 20000 });
});
