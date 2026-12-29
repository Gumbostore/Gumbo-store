import { loadCart, orderText, clearCart, saveCart, money } from "./cart.js";
import { renderProducts, renderCart, updateCartBadge, toast } from "./ui.js?v=gumbov3271";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Presença em tempo real: conta sessões anônimas por aba, sem coletar nomes,
// e sinaliza apenas se a pessoa está navegando ou no fluxo de compra.
const STORE_PRESENCE_CHANNEL = "gumbo-store-live-visitors-v1";
const storePresenceKey = globalThis.crypto?.randomUUID?.() || `visitor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
let storePresenceChannel = null;
let storePresenceLastState = "";
function trackStorePresence(force = false) {
  if (!storePresenceChannel) return;
  const state = document.querySelector("#checkout-section.open, #cart-drawer.open")
    ? "checkout" : "catalog";
  if (!force && state === storePresenceLastState) return;
  storePresenceLastState = state;
  storePresenceChannel.track({ state, seen_at: new Date().toISOString() }).catch?.(() => {});
}
function startStorePresence() {
  if (storePresenceChannel) return;
  try {
    storePresenceChannel = supabaseClient.channel(STORE_PRESENCE_CHANNEL, {
      config: { presence: { key: storePresenceKey } }
    });
    storePresenceChannel.subscribe(status => {
      if (status === "SUBSCRIBED") trackStorePresence(true);
    });
  } catch (error) {
    console.warn("Métricas de presença em tempo real indisponíveis:", error);
    storePresenceChannel = null;
  }
}
let gumboStoreEntered = window.__GUMBO_STORE_ENTERED__ === true;

window.addEventListener("gumbo:store-entered", () => {
  gumboStoreEntered = true;
  if (typeof window.__gumboStartAdPlayback === "function") window.__gumboStartAdPlayback();
});

let products = [];
let storeSettings = {
  online: false,
  pix_key: "",
  delivery_bot_username: "",
  delivery_bot_url: "",
  join_open: false,
  discount_percent: 0,
  discount_active: false,
  discount_event: "",
  discount_percent_ftf: 0,
  discount_active_ftf: false,
  discount_event_ftf: "",
  discount_percent_mm2: 0,
  discount_active_mm2: false,
  discount_event_mm2: "",
  catalog_enabled_ftf: true,
  catalog_enabled_mm2: true
};
let currentEventFilter = "";
let currentCategory = "Todas";
let currentGame = "mm2";
let currentSearch = "";
let currentSort = "popular";
let currentReviewSort = "recent";
let catalogDisplayProducts = [];
let catalogVisibleLimit = 10;
let catalogScrollBound = false;
const GUEST_VOTER_KEY = "thoune-review-voter-v1043";
let queuePreviewTimer = null;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function setHidden(element, hidden) {
  if (!element) return;
  element.classList.toggle("hidden", hidden);
  element.setAttribute("aria-hidden", hidden ? "true" : "false");
}

function ensureInteractionBarrier() {
  let barrier = $("#gumbo-interaction-barrier");
  if (!barrier) {
    barrier = document.createElement("div");
    barrier.id = "gumbo-interaction-barrier";
    barrier.setAttribute("aria-hidden", "true");
    barrier.setAttribute("tabindex", "-1");
    document.body.appendChild(barrier);
    ["wheel", "touchmove", "touchstart", "pointerdown", "pointerup", "click", "contextmenu"].forEach(type => {
      barrier.addEventListener(type, event => {
        if (type === "wheel" || type === "touchmove" || type === "touchstart") event.preventDefault();
        event.stopPropagation();
      }, { passive: false });
    });
  }
  return barrier;
}

function resetPanelScroll(element) {
  if (!element) return;
  const reset = () => {
    element.scrollTop = 0;
    element.querySelectorAll(".modal-card, .drawer-panel, .side-panel-inner, .checkout-content, .cart-items, .guest-review-content").forEach(node => {
      node.scrollTop = 0;
    });
  };
  reset();
  window.requestAnimationFrame(reset);
}

function syncOverlayLock() {
  const overlays = document.querySelectorAll(
    "#cart-drawer, #checkout-section, #favorites-panel, #product-modal, #terms-modal, .account-side-panel, #notifications-global-panel, #order-details-modal, .modal-shell.open, .side-panel.open"
  );
  const activeOverlays = Array.from(overlays).filter(el =>
    el.classList.contains("open") || el.classList.contains("active") || el.getAttribute("aria-hidden") === "false"
  );
  const open = activeOverlays.length > 0;

  const barrier = ensureInteractionBarrier();
  barrier.classList.toggle("visible", open);
  barrier.setAttribute("aria-hidden", open ? "false" : "true");
  barrier.style.setProperty("z-index", "2147483000", "important");

  activeOverlays.forEach(panel => {
    panel.style.setProperty("z-index", "2147483001", "important");
    panel.querySelectorAll(".modal-card, .drawer-panel, .side-panel-inner").forEach(card => {
      card.style.setProperty("z-index", "2147483002", "important");
    });
  });

  document.body.classList.toggle("overlay-lock", open);
  document.body.classList.toggle("purchase-flow-lock", open);
  document.documentElement.classList.toggle("gumbo-modal-open", open);
  trackStorePresence();

  ["#main-content", ".site-header", "header", ".site-footer", "footer"].forEach(selector => {
    document.querySelectorAll(selector).forEach(el => {
      if (open) el.setAttribute("inert", "");
      else el.removeAttribute("inert");
    });
  });

  const adVideo = $("#gumbo-ad-video");
  const adBanner = $("#gumbo-ad-tv");
  if (adBanner) adBanner.classList.toggle("gumbo-ad-paused", open);
  if (adVideo) {
    adVideo.controls = false;
    adVideo.removeAttribute("controls");
    adVideo.disablePictureInPicture = true;
    adVideo.setAttribute("disablepictureinpicture", "");
    // O anúncio não para durante o checkout: somente o áudio é silenciado.
    adVideo.muted = open;
    adVideo.defaultMuted = open;
    if (gumboStoreEntered && !adVideo.hidden && (adVideo.currentSrc || adVideo.src)) {
      const resume = adVideo.play();
      if (resume && typeof resume.catch === "function") resume.catch(() => {
        adVideo.muted = true;
        adVideo.play().catch(() => {});
      });
    }
  }
}
function openPanel(element) {
  if (!element) return;
  element.classList.add("open");
  element.classList.remove("hidden");
  element.setAttribute("aria-hidden", "false");
  syncOverlayLock();
  resetPanelScroll(element);
}

function closePanel(element) {
  if (!element) return;
  element.classList.remove("open");
  element.classList.add("hidden");
  element.setAttribute("aria-hidden", "true");
  syncOverlayLock();
}

function closeAllPanels() {
  ["#cart-drawer", "#checkout-section", "#favorites-panel", "#product-modal", "#terms-modal"]
    .forEach(id => closePanel($(id)));
}

function normalizeText(value) {
  return String(value || "").trim();
}

// Mantém o pedido e sua credencial privada no mesmo navegador/aparelho.
// Fechar a aba, trocar de aplicativo ou atualizar a página não encerra a compra.
// Pedidos antigos, sem token, continuam no fluxo legado até serem concluídos.
const GUEST_PENDING_ORDER_KEY = "thoune-pending-guest-order-v2";
const GUEST_PENDING_ORDER_TOKEN_KEY = "gumbo-pending-guest-order-token-v1";
const GUEST_DISMISSED_ORDER_KEY = "gumbo-dismissed-guest-order-v2:";
function getPendingGuestOrderAccessToken(orderId = getPendingGuestOrderId()) {
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_PENDING_ORDER_TOKEN_KEY) || "null");
    return saved && String(saved.order_id) === String(orderId) ? String(saved.token || "") : "";
  } catch (_) { return ""; }
}
function getPendingGuestOrderId() {
  try {
    const current = localStorage.getItem(GUEST_PENDING_ORDER_KEY);
    if (current) return current;
    // Migra o identificador usado pelas versões V27–V29 sem perder pedidos em andamento.
    const legacy = localStorage.getItem("thoune-pending-guest-order") || sessionStorage.getItem("thoune-pending-guest-order") || "";
    if (legacy) {
      localStorage.setItem(GUEST_PENDING_ORDER_KEY, legacy);
      localStorage.removeItem("thoune-pending-guest-order");
      sessionStorage.removeItem("thoune-pending-guest-order");
    }
    return legacy;
  } catch (_) { return ""; }
}
function setPendingGuestOrderId(orderId, accessToken = "") {
  try {
    localStorage.setItem(GUEST_PENDING_ORDER_KEY, String(orderId));
    if (accessToken) {
      localStorage.setItem(GUEST_PENDING_ORDER_TOKEN_KEY, JSON.stringify({ order_id: String(orderId), token: String(accessToken) }));
    } else {
      const saved = JSON.parse(localStorage.getItem(GUEST_PENDING_ORDER_TOKEN_KEY) || "null");
      if (!saved || String(saved.order_id) !== String(orderId)) localStorage.removeItem(GUEST_PENDING_ORDER_TOKEN_KEY);
    }
    localStorage.removeItem("thoune-pending-guest-order");
    localStorage.removeItem(`${GUEST_DISMISSED_ORDER_KEY}${orderId}`);
  } catch (_) {}
}
function clearPendingGuestOrderId(orderId = "") {
  try {
    const current = getPendingGuestOrderId();
    if (!orderId || current === String(orderId)) {
      localStorage.removeItem(GUEST_PENDING_ORDER_KEY);
      const saved = JSON.parse(localStorage.getItem(GUEST_PENDING_ORDER_TOKEN_KEY) || "null");
      if (!orderId || !saved || String(saved.order_id) === String(orderId)) localStorage.removeItem(GUEST_PENDING_ORDER_TOKEN_KEY);
      sessionStorage.removeItem("thoune-pending-guest-order");
    }
  } catch (_) {}
}
function dismissGuestOrderFlow(orderId) {
  if (!orderId) return;
  try { localStorage.setItem(`${GUEST_DISMISSED_ORDER_KEY}${orderId}`, "1"); } catch (_) {}
  clearPendingGuestOrderId(orderId);
  guestOrderSessionToken += 1;
  guestOrderCancelInProgress = false;
  stopGuestOrderStatusPolling();
}
function wasGuestOrderFlowDismissed(orderId) {
  try { return localStorage.getItem(`${GUEST_DISMISSED_ORDER_KEY}${orderId}`) === "1"; } catch (_) { return false; }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function setMessage(element, message = "", type = "") {
  if (!element) return;
  element.textContent = message;
  element.className = "message";
  if (type) element.classList.add(type);
  setHidden(element, !message);
}

function formatDate(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  } catch { return ""; }
}

function playOpeningEffect() {
  // A abertura da Gumbo Store usa estrelas decorativas no próprio painel.
  // Não criar mais a camada antiga de morcegos.
}

function initializeTheme() {
  document.body.classList.remove("theme-light");
  localStorage.removeItem("thoune-theme");
}

function openTerms() {
  const modal = $("#terms-modal");
  if (!modal) return;
  openPanel(modal);
  const card = modal.querySelector(".terms-card");
  if (card) card.scrollTop = 0;
}

async function loadStoreSettings() {
  // O endpoint público usado pela vitrine garante somente id/online.
  // Configurações opcionais são buscadas separadamente para que uma coluna
  // ausente na VIEW nunca force o atendimento para offline.
  const { data: statusData, error: statusError } = await supabaseClient
    .from("public_store_settings")
    .select("id, online")
    .eq("id", 1)
    .maybeSingle();

  if (statusError) {
    console.error("Erro ao carregar o status público do atendimento:", statusError);
    storeSettings = { ...storeSettings, online: false };
    updateStoreStatus();
    return;
  }

  storeSettings = { ...storeSettings, online: Boolean(statusData?.online) };

  // Dados públicos estritamente necessários ao checkout são entregues por RPC
  // SECURITY DEFINER, sem liberar SELECT público na tabela administrativa.
  const { data: checkoutSettings, error: checkoutSettingsError } = await supabaseClient
    .rpc("get_public_checkout_settings");

  if (checkoutSettingsError) {
    console.warn("Não foi possível carregar as configurações públicas do checkout. Execute o SQL de migração incluído no ZIP:", checkoutSettingsError.message);
  } else if (checkoutSettings) {
    const publicSettings = Array.isArray(checkoutSettings) ? checkoutSettings[0] : checkoutSettings;
    storeSettings = {
      ...storeSettings,
      pix_key: publicSettings?.pix_key || "",
      delivery_bot_url: publicSettings?.delivery_bot_url || "",
      join_open: publicSettings?.join_open !== false,
      discount_percent: Number(publicSettings?.discount_percent) || 0,
      discount_active: Boolean(publicSettings?.discount_active),
      discount_event: publicSettings?.discount_event || "",
      discount_percent_ftf: Number(publicSettings?.discount_percent_ftf) || 0,
      discount_active_ftf: Boolean(publicSettings?.discount_active_ftf),
      discount_event_ftf: publicSettings?.discount_event_ftf || "",
      discount_percent_mm2: Number(publicSettings?.discount_percent_mm2) || 0,
      discount_active_mm2: Boolean(publicSettings?.discount_active_mm2),
      discount_event_mm2: publicSettings?.discount_event_mm2 || "",
      catalog_enabled_ftf: publicSettings?.catalog_enabled_ftf !== false,
      catalog_enabled_mm2: publicSettings?.catalog_enabled_mm2 !== false
    };
  }

  updateStoreStatus();
}

function updateStoreStatus() {
  const online = Boolean(storeSettings.online);
  const text = online ? "Atendimento online" : "Atendimento offline";
  const serviceStatus = $("#service-status");
  if (serviceStatus) {
    const dot = serviceStatus.querySelector("span");
    const label = serviceStatus.querySelector("strong");
    if (label) label.textContent = text;
    if (dot) dot.classList.toggle("offline-dot", !online);
    serviceStatus.classList.toggle("offline", !online);
  }
  const headerStatus = $("#header-store-status");
  if (headerStatus) {
    const dot = headerStatus.querySelector(".status-dot");
    const label = headerStatus.querySelector(".status-text");
    if (label) label.textContent = text;
    if (dot) dot.classList.toggle("offline", !online);
    headerStatus.classList.toggle("offline", !online);
  }
}

function getDiscountPercent(product) {
  const individual = Number(product?.discount_percent) || 0;
  if (product?.discount_active && individual > 0) return Math.min(100, individual);
  const game = String(product?.game || "ftf").toLowerCase() === "mm2" ? "mm2" : "ftf";
  const gameActive = storeSettings[`discount_active_${game}`] ?? storeSettings.discount_active;
  const gamePercent = storeSettings[`discount_percent_${game}`] ?? storeSettings.discount_percent;
  const gameEvent = storeSettings[`discount_event_${game}`] ?? storeSettings.discount_event;
  if (gameActive && (!gameEvent || gameEvent === (product?.event_name || ""))) return Math.min(100, Number(gamePercent) || 0);
  return 0;
}

function getEffectivePrice(price, discount = 0) {
  const value = Number(price) || 0;
  const pct = Math.min(100, Math.max(0, Number(discount) || 0));
  if (!pct) return value;
  return Math.max(0, Math.round(value * (1 - pct / 100) * 100) / 100);
}

function getProductPrice(product) {
  return getEffectivePrice(product?.price, getDiscountPercent(product));
}

async function loadProducts() {
  setHidden($("#catalog-loading"), false);
  setHidden($("#empty-state"), true);
  try {
    const { data, error } = await supabaseClient
      .from("products")
      .select("*")
      .eq("active", true)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) throw error;
    products = Array.isArray(data) ? data : [];
    renderCatalog();
  } catch (error) {
    console.error("Erro ao carregar produtos:", error);
    products = [];
    if ($("#catalog-count")) $("#catalog-count").textContent = "Não foi possível carregar o catálogo. Tente atualizar a página.";
    setHidden($("#empty-state"), false);
  } finally {
    setHidden($("#catalog-loading"), true);
  }
}

function getFilteredProducts() {
  let result = [...products].filter(p => String(p.game || "ftf").toLowerCase() === "mm2");
  if (currentCategory !== "Todas") {
    result = result.filter(p => String(p.category || "").toLowerCase() === currentCategory.toLowerCase());
  }

  if (currentSearch) {
    const q = currentSearch.toLowerCase();
    result = result.filter(p => String(p.name || "").toLowerCase().includes(q) || String(p.category || "").toLowerCase().includes(q));
  }
  if (currentSort === "low") result.sort((a,b) => getProductPrice(a) - getProductPrice(b));
  else if (currentSort === "high") result.sort((a,b) => getProductPrice(b) - getProductPrice(a));
  else result.sort((a,b) => {
    const aExclusive = String(a.category || "").toLowerCase() === "exclusiva" ? 0 : 1;
    const bExclusive = String(b.category || "").toLowerCase() === "exclusiva" ? 0 : 1;
    if (aExclusive !== bExclusive) return aExclusive - bExclusive;
    return Number(a.sort_order || 0) - Number(b.sort_order || 0);
  });
  return result;
}

let gumboShowcaseTimer = null;
let gumboShowcaseIndex = 0;
function renderGumboMotionShowcase(items = []) {
  const section = $("#gumbo-motion-showcase");
  const stage = $("#gumbo-showcase-products");
  if (!section || !stage) return;
  const featured = items.filter(item => item && item.name).slice(0, 12);
  if (!featured.length) {
    section.hidden = true;
    if (gumboShowcaseTimer) window.clearInterval(gumboShowcaseTimer);
    gumboShowcaseTimer = null;
    return;
  }
  section.hidden = false;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const draw = () => {
    const count = Math.min(3, featured.length);
    const cards = Array.from({ length: count }, (_, slot) => featured[(gumboShowcaseIndex + slot) % featured.length]);
    stage.classList.add("is-changing");
    window.setTimeout(() => {
      stage.innerHTML = cards.map((item, slot) => {
        const image = item.image
          ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" loading="lazy">`
          : `<span class="gumbo-showcase-placeholder">✦</span>`;
        const price = money(getProductPrice(item));
        const stock = Math.max(0, Math.floor((Number(item.stock) || 0) - (Number(item.stock_reserved) || 0)));
        return `<article class="gumbo-showcase-item gumbo-showcase-item-${slot + 1}"><div class="gumbo-showcase-item-image">${image}</div><span class="gumbo-showcase-item-rarity">${escapeHtml(item.category || "MM2")}</span><strong>${escapeHtml(item.name)}</strong><b>${price}</b><small>${stock > 0 && !item.out_of_stock ? "Disponível sob encomenda" : "Consulte disponibilidade"}</small></article>`;
      }).join("");
      stage.classList.remove("is-changing");
    }, reducedMotion ? 0 : 180);
  };
  if (gumboShowcaseTimer) window.clearInterval(gumboShowcaseTimer);
  gumboShowcaseIndex = 0;
  draw();
  if (!reducedMotion && featured.length > 1) {
    gumboShowcaseTimer = window.setInterval(() => {
      gumboShowcaseIndex = (gumboShowcaseIndex + 1) % featured.length;
      draw();
    }, 3600);
  }
}

function renderCatalog() {
  currentGame = "mm2";
  const gameEnabled = storeSettings.catalog_enabled_mm2 !== false;
  const notice = $("#catalog-blocked-notice");
  const blockedTitle = $("#catalog-blocked-title");
  const blockedDescription = $("#catalog-blocked-description");
  if (notice) notice.hidden = gameEnabled;
  if (blockedTitle) blockedTitle.textContent = currentGame === "mm2" ? "Murder Mystery 2 indisponível" : "Flee the Facility indisponível";
  if (blockedDescription) blockedDescription.textContent = "Não estamos atendendo este jogo no momento. Tente novamente mais tarde! 💙";
  [$("#product-grid"), $("#category-row"), $(".catalog-tools"), $("#catalog-count")].forEach(el => { if (el) el.hidden = !gameEnabled; });
  if (!gameEnabled) {
    catalogDisplayProducts = [];
    catalogVisibleLimit = 0;
    renderProducts([]);
    renderGumboMotionShowcase([]);
    setHidden($("#empty-state"), true);
    return;
  }
  const filtered = getFilteredProducts();
  if ($("#catalog-count")) $("#catalog-count").textContent = `${filtered.length} ${filtered.length === 1 ? "item" : "itens"}`;
  catalogDisplayProducts = filtered.map(product => ({
    ...product,
    price: getProductPrice(product),
    original_price: Number(product.price) || 0,
    discount_percent: getDiscountPercent(product)
  }));
  catalogVisibleLimit = Math.min(10, catalogDisplayProducts.length);
  renderGumboMotionShowcase(products.filter(item => String(item.game || "ftf").toLowerCase() === "mm2").map(item => ({ ...item, price: getProductPrice(item) })));
  renderProducts(catalogDisplayProducts.slice(0, catalogVisibleLimit));
  const grid = $("#product-grid");
  // Carrega mais 10 itens quando o cliente rola dentro do painel do catálogo.
  if (grid && !catalogScrollBound) {
    grid.addEventListener("scroll", () => {
      if (catalogVisibleLimit >= catalogDisplayProducts.length) return;
      if (grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 140) {
        const oldTop = grid.scrollTop;
        catalogVisibleLimit = Math.min(catalogVisibleLimit + 10, catalogDisplayProducts.length);
        renderProducts(catalogDisplayProducts.slice(0, catalogVisibleLimit));
        grid.scrollTop = oldTop;
        animateCatalogCards();
      }
    }, { passive: true });
    catalogScrollBound = true;
  }
  animateCatalogCards();
  setHidden($("#empty-state"), filtered.length !== 0);
}

function animateCatalogCards() {
  // Entrada suave dos cards conforme aparecem na rolagem vertical
  const cards = $$("#product-grid .product-card");
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add("card-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: "0px 0px 60px 0px" });
    cards.forEach(card => {
      card.classList.remove("card-visible");
      observer.observe(card);
    });
  } else {
    cards.forEach(card => card.classList.add("card-visible"));
  }
}

function resetCatalogFilters() {
  currentEventFilter = "";
  document.querySelectorAll(".event-filter-option").forEach(b => b.classList.toggle("active", b.dataset.eventFilter === ""));
  currentCategory = "Todas";
  currentSearch = "";
  currentSort = "popular";
  if ($("#search-input")) $("#search-input").value = "";
  if ($("#sort-select")) $("#sort-select").value = "popular";
  if ($("#sort-trigger")) $("#sort-trigger").textContent = "Mais populares";
  $("#sort-options")?.querySelectorAll("[data-sort-value]").forEach(item => item.classList.toggle("active", item.dataset.sortValue === "popular"));
  $$(".category").forEach(b => b.classList.toggle("active", b.dataset.category === "Todas"));
  renderCatalog();
}

function favoriteKey(id) { return `thoune-fav-${id}`; }
function isFavorite(id) { return localStorage.getItem(favoriteKey(id)) === "1"; }

function toggleFavorite(id) { return; }

function renderFavoritesPanel() {
  const container = $("#favorites-list");
  if (!container) return;
  const favorites = products.filter(p => isFavorite(p.id));
  if (!favorites.length) {
    container.innerHTML = `<div class="empty-panel"><strong>Nenhum favorito ainda.</strong><p>Toque no coração de um item para adicioná-lo aos favoritos.</p></div>`;
    return;
  }
  container.innerHTML = favorites.map(product => `
    <article class="favorite-item">
      <div class="favorite-item-image">${product.image ? `<img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}">` : ""}</div>
      <div class="favorite-item-info"><strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.category || "")}</span><b>${money(getProductPrice(product))}</b></div>
      
    </article>`).join("");
}

function openProductModal(productId) {
  const product = products.find(p => String(p.id) === String(productId));
  const modal = $("#product-modal");
  const content = $("#product-modal-content");
  if (!product || !modal || !content) return;
  const price = getProductPrice(product);
  const original = Number(product.price) || 0;
  const stockQuantity = Math.max(0, Math.floor((Number(product.stock) || 0) - (Number(product.stock_reserved) || 0)));
  const unavailable = Boolean(product.out_of_stock) || stockQuantity <= 0;
  content.innerHTML = `
    <div class="product-detail">
      ${product.image ? `<div class="product-detail-image"><img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}"></div>` : ""}
      <div class="product-detail-info">
        <span class="product-detail-category rarity rarity-${String(product.category || "item").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()}">${escapeHtml(product.category || "")}</span>
        <h2>${escapeHtml(product.name)}</h2>
        <div class="product-detail-price"><strong>${money(price)}</strong>${price < original ? `<span class="product-detail-original">${money(original)}</span>` : ""}</div>
        ${product.description ? `<p>${escapeHtml(product.description)}</p>` : ""}
        <p class="product-stock-label">${unavailable ? "Sem estoque" : `Disponível: ${stockQuantity} unidade(s)`}</p>
        <button type="button" class="primary-button" data-product-add="${escapeHtml(product.id)}" ${unavailable ? "disabled aria-disabled=\"true\"" : ""}>${unavailable ? "Sem estoque" : "Adicionar ao carrinho"}</button>
      </div>
    </div>`;
  openPanel(modal);
}

function syncCartUI() {
  const cart = loadCart();
  updateCartBadge(cart);
  if ($("#cart-count")) $("#cart-count").textContent = String(cart.reduce((s,i) => s + Math.max(0, Number(i.qty)||0), 0));
}

function openCart() { renderCart(loadCart()); syncCartUI(); openPanel($("#cart-drawer")); }
function closeCart() { closePanel($("#cart-drawer")); }

function clearShoppingCart() {
  clearCart();
  renderCart([]);
  syncCartUI();
  toast("Carrinho limpo.");
}

function renderCheckout() {
  const cart = loadCart();
  const container = $("#checkout-items");
  if (!container) return;
  container.innerHTML = cart.map(item => {
    const qty = Number(item.qty) || 1;
    const price = Number(item.price) || 0;
    const original = Number(item.original_price ?? price) || price;
    const hasDiscount = original > price + 0.001;
    const pct = Number(item.discount_percent) || (hasDiscount ? Math.round((1 - price/original)*100) : 0);
    const image = item.image
      ? `<img class="checkout-item-image" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" loading="lazy">`
      : `<span class="checkout-item-image checkout-item-image-fallback" aria-hidden="true">📦</span>`;
    return `<div class="checkout-item">${image}<div class="checkout-item-main"><strong class="checkout-item-name">${escapeHtml(item.name)}</strong><small>Quantidade: ${qty}${hasDiscount ? ` · -${pct}% OFF` : ""}</small></div><div class="checkout-item-price">${hasDiscount ? `<del>${money(original*qty)}</del>` : ""}<strong>${money(price*qty)}</strong></div></div>`;
  }).join("");
  const total = cart.reduce((sum,item) => sum + (Number(item.price)||0)*(Number(item.qty)||0), 0);
  if ($("#checkout-total")) $("#checkout-total").textContent = money(total);
  if ($("#checkout-pix-key")) $("#checkout-pix-key").textContent = storeSettings.pix_key || "Pix indisponível";
  const checkoutGame = "mm2";
  const deliverySummary = $("#checkout-delivery-summary");
  const deliveryDescription = $("#checkout-delivery-description");
  const deliveryLink = $("#checkout-delivery-link");
  if (checkoutGame === "mm2") {
    if (deliverySummary) deliverySummary.innerHTML = "🗡️ Entrega Murder Mystery 2 <span>Saiba mais</span>";
    if (deliveryDescription) deliveryDescription.textContent = "Por segurança, o link do servidor privado será liberado somente depois que o pagamento for confirmado.";
    if (deliveryLink) { deliveryLink.href = "#"; deliveryLink.classList.add("hidden"); deliveryLink.textContent = "O link será liberado após a confirmação do pagamento"; }
  } else {
    if (deliverySummary) deliverySummary.innerHTML = "🗡️ Entrega Murder Mystery 2 <span>Saiba mais</span>";
    if (deliveryDescription) deliveryDescription.textContent = "O perfil do bot de entrega será apresentado depois que o pagamento for confirmado.";
    if (deliveryLink) { deliveryLink.href = "#"; deliveryLink.classList.add("hidden"); deliveryLink.textContent = "O bot será liberado após a confirmação do pagamento"; }
  }
  if ($("#checkout-tiktok")) $("#checkout-tiktok").value = "";
  if ($("#checkout-roblox")) $("#checkout-roblox").value = "";
  if ($("#checkout-pix-name")) $("#checkout-pix-name").value = "";
  setMessage($("#checkout-message"), "");
  setQueuePreviewMessage("Consultando a fila...");
  startQueuePreviewPolling();
}

async function openCheckout() {
  const cart = loadCart();
  if (!cart.length) return toast("Adicione pelo menos um produto ao carrinho.");
  if (storeSettings.catalog_enabled_mm2 === false) return toast("O catálogo está temporariamente indisponível.", "error");
  if (!storeSettings.online) return toast("O atendimento está offline no momento.");
  // Uma nova sessão de checkout invalida respostas antigas de pedidos anteriores.
  guestOrderSessionToken += 1;
  stopGuestOrderStatusPolling();

  // Transição atômica: o carrinho é ocultado e o checkout aberto na mesma
  // operação, sem liberar a barreira nem permitir que o anúncio retome entre os painéis.
  const cartPanel = $("#cart-drawer");
  if (cartPanel) {
    cartPanel.classList.remove("open");
    cartPanel.classList.add("hidden");
    cartPanel.setAttribute("aria-hidden", "true");
  }
  renderCheckout();
  const checkoutPanel = $("#checkout-section");
  if (checkoutPanel) {
    checkoutPanel.classList.add("open");
    checkoutPanel.classList.remove("hidden");
    checkoutPanel.setAttribute("aria-hidden", "false");
  }
  syncOverlayLock();
  resetPanelScroll(checkoutPanel);
  // O cliente sai do carrinho e vai diretamente para a etapa Pix.
  void createGuestOrder();
}

const GUEST_QUEUE_ACTIVE_STATUSES = [
  "payment_confirmed",
  "awaiting_delivery"
]; // somente pedidos que já estão na fila de entrega

function setQueuePreviewMessage(message, type = "") {
  const el = $("#checkout-queue-preview");
  if (!el) return;
  el.className = "checkout-queue-preview" + (type ? ` ${type}` : "");
  el.innerHTML = message;
}

async function refreshQueuePreview() {
  const { data, error } = await supabaseClient.rpc("get_guest_queue_preview");
  if (error) {
    console.error("get_guest_queue_preview:", error);
    setQueuePreviewMessage("A posição da fila será calculada no momento da confirmação.");
    return;
  }
  const position = Number(data);
  if (!Number.isFinite(position) || position < 1) {
    setQueuePreviewMessage("A posição da fila será calculada no momento da confirmação.");
    return;
  }
  setQueuePreviewMessage(`<strong>📋 Se você confirmar o pedido agora, sua posição estimada será <span>#${position}</span>.</strong><small>A fila pode mudar enquanto você preenche os dados, porque novos pedidos podem entrar antes da sua confirmação.</small>`);
}

function startQueuePreviewPolling() {
  if (queuePreviewTimer) clearInterval(queuePreviewTimer);
  refreshQueuePreview();
  queuePreviewTimer = window.setInterval(() => {
    const panel = $("#checkout-section");
    if (!panel?.classList.contains("open")) return;
    refreshQueuePreview();
  }, 5000);
}

function stopQueuePreviewPolling() {
  if (queuePreviewTimer) {
    clearInterval(queuePreviewTimer);
    queuePreviewTimer = null;
  }
}


function normalizeTikTokUsername(value) {
  return String(value || "")
    .trim()
    .replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, "")
    .replace(/^@+/, "")
    .replace(/[?#/].*$/, "")
    .trim();
}

async function createGuestOrder() {
  guestOrderSessionToken += 1;
  stopGuestOrderStatusPolling();
  if (!storeSettings.online) return setMessage($("#checkout-message"), "A loja está offline no momento.", "error");
  const cart = loadCart();
  if (!cart.length) return setMessage($("#checkout-message"), "Seu carrinho está vazio.", "error");
  if (storeSettings.catalog_enabled_mm2 === false) return setMessage($("#checkout-message"), "O catálogo está temporariamente indisponível.", "error");
  const tiktokUsername = normalizeTikTokUsername($("#checkout-tiktok")?.value || "");
  if (!/^[a-z0-9._]{2,40}$/i.test(tiktokUsername)) {
    const field = $("#checkout-tiktok");
    field?.focus();
    return setMessage($("#checkout-message"), "Informe seu @ do TikTok para continuar (sem espaços).", "error");
  }
  const items = cart.map(item => ({ product_id: item.id, quantity: Math.max(1, Math.floor(Number(item.qty)||1)) }));
  const button = $("#confirm-order-button");
  if (button) { button.disabled = true; button.textContent = "Preparando Pix..."; }
  setMessage($("#checkout-message"), "Preparando seu pedido...", "");
  const { data, error } = await supabaseClient.rpc("create_guest_order_with_tiktok", { p_items: items, p_tiktok_username: tiktokUsername });
  if (button) { button.disabled = false; button.textContent = "Realizar compra"; }
  if (error) {
    console.error("create_guest_order:", error);
    return setMessage($("#checkout-message"), error.message || "Não foi possível criar o pedido. Tente novamente.", "error");
  }
  const orderId = data?.order_id || data?.id;
  const accessToken = String(data?.guest_access_token || "");
  const total = Number(data?.total);
  if (!orderId || !accessToken) return setMessage($("#checkout-message"), "O Supabase não retornou a credencial segura do pedido.", "error");
  setPendingGuestOrderId(orderId, accessToken);
  try {
    const cartTotal = cart.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.qty) || 0), 0);
    sessionStorage.setItem("gumbo-cancel-cart-snapshot", JSON.stringify({ orderId:String(orderId), items:cart, total:cartTotal, tiktokUsername }));
  } catch (_) {}
  try { sessionStorage.setItem("gumbo-order-actions", JSON.stringify({orderId:String(orderId),copied:false,paid:false})); } catch (_) {}
  try { sessionStorage.setItem("gumbo-order-delivery-meta",JSON.stringify({orderId:String(orderId),game:"mm2"})); } catch (_) {}
  clearCart(); syncCartUI(); renderCart([]); stopQueuePreviewPolling();
  renderGuestPixPanel(orderId, Number.isFinite(total)?total:0, null, tiktokUsername);
  toast(`Pedido #${String(orderId).slice(0,8).toUpperCase()} criado. Faça o Pix e copie os dados do pedido.`);
}

function renderGuestPixPanel(orderId, total, queuePosition = null, tiktokUsername = "") {
  const content = $("#checkout-section .checkout-content");
  if (!content) return;
  const shortId = String(orderId).slice(0, 8).toUpperCase();
  let snapshot = null;
  let actionState = { orderId:String(orderId), copied:false, paid:false };
  try {
    snapshot = JSON.parse(sessionStorage.getItem("gumbo-cancel-cart-snapshot") || "null");
    const savedActions = JSON.parse(sessionStorage.getItem("gumbo-order-actions") || "null");
    if (savedActions?.orderId === String(orderId)) actionState = { ...actionState, ...savedActions };
  } catch (_) {}
  const orderItems = snapshot?.orderId === String(orderId) && Array.isArray(snapshot.items) ? snapshot.items : [];
  const itemsMarkup = orderItems.length ? orderItems.map(item => {
    const qty = Math.max(1, Math.floor(Number(item.qty) || 1));
    const unitPrice = Number(item.price) || 0;
    const image = item.image
      ? `<img class="checkout-item-image" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name || "Produto")}" loading="lazy">`
      : `<span class="checkout-item-image checkout-item-image-fallback" aria-hidden="true">📦</span>`;
    return `<div class="checkout-item guest-payment-item">${image}<div class="checkout-item-main"><strong class="checkout-item-name">${escapeHtml(item.name || "Produto")}</strong><small>Quantidade: ${qty}</small></div><div class="checkout-item-price"><strong>${money(unitPrice * qty)}</strong></div></div>`;
  }).join("") : `<p class="checkout-help">Os produtos deste pedido estão registrados no código acima.</p>`;
  const paymentEnabled = Boolean(actionState.copied);
  content.innerHTML = `
    <div class="checkout-success-card guest-status-panel" data-order-id="${escapeHtml(orderId)}" style="padding:24px;text-align:center;">
      <p class="eyebrow">PAGAMENTO VIA PIX</p><h2 style="margin:8px 0;">Realize seu pagamento</h2>
      <p>Pedido <strong>#${escapeHtml(shortId)}</strong>. TikTok: <strong>@${escapeHtml(tiktokUsername || snapshot?.tiktokUsername || "")}</strong>. Confira os produtos e faça o Pix no valor exato.</p>
      <div class="guest-payment-items" aria-label="Produtos do pedido">${itemsMarkup}</div>
      <div class="checkout-total" style="margin:18px 0;"><span>Total do pedido</span><strong>${money(total)}</strong></div>
      <div class="pix-visual pix-gumbo-frame" aria-label="QR Code Pix"><div class="pix-qr-shell"><img src="pix-qr.png" alt="QR Code para pagamento via Pix" class="pix-qr" width="260" height="260"></div></div>
      <div class="pix-key-box"><span class="pix-key-label">Chave Pix</span><div class="pix-key-row"><strong class="pix-key-value">${escapeHtml(storeSettings.pix_key || "Pix indisponível")}</strong><button type="button" class="secondary-button" id="copy-pix-key-success">Copiar Pix</button></div></div>
      <button type="button" class="secondary-button full" id="payment-copy-order-button" style="margin-top:14px;">📋 Copiar pedido para enviar no TikTok</button>
      <button type="button" class="primary-button full" id="guest-payment-done" data-order-id="${escapeHtml(orderId)}" ${paymentEnabled ? "" : "disabled"} style="margin-top:10px;${paymentEnabled ? "" : "opacity:.55;cursor:not-allowed;"}">${paymentEnabled ? "Realizei o pagamento" : "Copie o pedido para liberar a confirmação"}</button>
      <button type="button" class="secondary-button full" id="guest-cancel-order" style="margin-top:10px;border-color:#d9534f;color:#ff8585;">← Voltar e cancelar o pedido</button>
      <p class="checkout-message" id="guest-order-message" aria-live="polite"></p>
      <p class="checkout-help">Depois de copiar o pedido, clique em “Já realizei o pagamento”. O aviso será enviado à loja. A confirmação do Pix ainda será conferida pela equipe.</p>
    </div>`;
  resetPanelScroll($("#checkout-section"));
  $("#copy-pix-key-success")?.addEventListener("click", copyPixKey);
  $("#payment-copy-order-button")?.addEventListener("click", () => copyGuestOrderMessage(orderId));
  $("#guest-payment-done")?.addEventListener("click", () => requestGuestPaymentVerification(orderId));
  $("#guest-cancel-order")?.addEventListener("click", () => cancelGuestOrder(orderId));
}
async function copyGuestOrderMessage(orderId) {
  let snap=null; try { snap=JSON.parse(sessionStorage.getItem("gumbo-cancel-cart-snapshot")||"null"); } catch (_) {}
  const items=snap?.orderId===String(orderId)&&Array.isArray(snap.items)?snap.items:[];
  const shortId=String(orderId).slice(0,8).toUpperCase();
  const total=Number(snap?.total)||items.reduce((sum,item)=>sum+(Number(item.price)||0)*(Number(item.qty)||0),0);
  const itemLines = items.length
    ? items.map(item => `• ${String(item.name || "Produto")}${Number(item.qty) > 1 ? ` (x${Math.floor(Number(item.qty))})` : ""}`).join("\n")
    : "• Itens registrados no pedido.";
  const message=`𝗚𝗨𝗠𝗕𝗢 𝗦𝗧𝗢𝗥𝗘 💙🐱\n\n𝙋𝙚𝙙𝙞𝙙𝙤 : ${shortId}\nTikTok: @${String(snap?.tiktokUsername || "").replace(/^@+/,"")}\n🫧 Itens escolhidos:\n${itemLines}\n\n💰 Valor total:\n${money(total)}`;
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(message);
    else throw new Error("Área de transferência indisponível");
    updateGuestOrderAction(orderId,"copied");
    const paymentButton = $("#guest-payment-done");
    if (paymentButton) {
      paymentButton.disabled = false;
      paymentButton.style.opacity = "1";
      paymentButton.style.cursor = "pointer";
      paymentButton.textContent = "Realizei o pagamento";
    }
    toast("Pedido copiado! Agora você pode confirmar que realizou o pagamento.");
    await closeGuestCheckoutWhenActionsComplete(orderId);
  } catch (err) { console.warn(err); setMessage($("#guest-order-message"),"Não foi possível copiar automaticamente. Tente novamente.","error"); }
}

function updateGuestOrderAction(orderId, action) {
  let state={orderId:String(orderId),copied:false,paid:false};
  try { const saved=JSON.parse(sessionStorage.getItem("gumbo-order-actions")||"null"); if(saved?.orderId===String(orderId)) state={...state,...saved}; } catch (_) {}
  state[action]=true; try { sessionStorage.setItem("gumbo-order-actions",JSON.stringify(state)); } catch (_) {}
  return state;
}

async function closeGuestCheckoutWhenActionsComplete(orderId) {
  let state={}; try { state=JSON.parse(sessionStorage.getItem("gumbo-order-actions")||"{}"); } catch (_) {}
  if(state.orderId===String(orderId)&&state.copied&&state.paid) {
    closePanel($("#checkout-section"));
    toast("Tudo certo! Seu pedido foi copiado e o aviso de pagamento foi enviado.");
  }
}

function bindGuestProofControls(orderId) {
  $("#guest-proof-file")?.addEventListener("change", () => {
    const input = $("#guest-proof-file");
    const file = input?.files?.[0];
    const preview = $("#guest-proof-preview");
    if (!preview) return;
    preview.innerHTML = "";
    if (!file) return;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const imageByExtension = ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(ext);
    if (!(file.type.startsWith("image/") || (!file.type && imageByExtension))) {
      preview.textContent = "Escolha uma imagem JPG, PNG, WEBP, GIF ou HEIC/HEIF.";
      if (input) input.value = "";
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      preview.textContent = "A imagem precisa ter no máximo 10 MB.";
      if (input) input.value = "";
      return;
    }
    // HEIC/HEIF pode não ser exibido pelo navegador, mas ainda pode ser enviado.
    if (file.type !== "image/heic" && file.type !== "image/heif" && !["heic", "heif"].includes(ext)) {
      const url = URL.createObjectURL(file);
      const image = document.createElement("img");
      image.src = url;
      image.alt = "Prévia do comprovante";
      image.style.cssText = "display:block;max-width:100%;max-height:240px;margin:auto;border-radius:12px;object-fit:contain;";
      preview.appendChild(image);
    } else {
      const note = document.createElement("p");
      note.textContent = "Imagem selecionada. A prévia deste formato pode não ser exibida, mas você pode enviá-la.";
      preview.appendChild(note);
    }
    const label = document.createElement("p");
    label.style.textAlign = "center";
    label.textContent = `${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`;
    preview.appendChild(label);
  });
  $("#guest-proof-send")?.addEventListener("click", () => uploadGuestPaymentProof(orderId));
  $("#guest-payment-done")?.addEventListener("click", () => requestGuestPaymentVerification(orderId));
}

async function handleGuestPixExit({ openCartAfter = false } = {}) {
  // Sair/fechar o painel nunca cancela um pedido. O cancelamento só acontece
  // pelo botão explícito de cancelar dentro da etapa de pagamento.
  closePanel($("#checkout-section"));
  if (openCartAfter) openCart();
}

function getCancelledGuestOrderIds() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem("thoune-cancelled-guest-orders") || "[]"));
  } catch (_) {
    return new Set();
  }
}

function markGuestOrderCancelledLocally(orderId) {
  const ids = getCancelledGuestOrderIds();
  ids.add(String(orderId));
  sessionStorage.setItem("thoune-cancelled-guest-orders", JSON.stringify([...ids]));
}

function unmarkGuestOrderCancelledLocally(orderId) {
  const ids = getCancelledGuestOrderIds();
  ids.delete(String(orderId));
  sessionStorage.setItem("thoune-cancelled-guest-orders", JSON.stringify([...ids]));
}

function wasGuestOrderCancelledLocally(orderId) {
  return getCancelledGuestOrderIds().has(String(orderId));
}

function isCurrentGuestOrder(orderId) {
  return String(getPendingGuestOrderId()) === String(orderId) && !wasGuestOrderCancelledLocally(orderId);
}

function restoreCancelledCart(orderId) {
  try {
    const snapshot = JSON.parse(sessionStorage.getItem("gumbo-cancel-cart-snapshot") || "null");
    if (snapshot?.orderId !== String(orderId) || !Array.isArray(snapshot.items)) return;
    const currentCart = loadCart();
    const merged = [...snapshot.items];
    currentCart.forEach(item => {
      const found = merged.find(entry => String(entry.id) === String(item.id));
      if (found) found.qty = Math.max(1, Number(found.qty) || 1) + Math.max(1, Number(item.qty) || 1);
      else merged.push(item);
    });
    saveCart(merged);
    sessionStorage.removeItem("gumbo-cancel-cart-snapshot");
    syncCartUI();
    renderCart(merged);
  } catch (restoreError) {
    console.warn("Não foi possível restaurar o carrinho cancelado:", restoreError);
  }
}

async function cancelGuestOrder(orderId, { silent = false } = {}) {
  if (!orderId) return false;
  if (!silent && !window.confirm("Deseja cancelar este pedido? Ele sairá da fila e os produtos voltarão ao seu carrinho para você poder continuar comprando.")) return false;

  const guestAccessToken = getPendingGuestOrderAccessToken(orderId);
  markGuestOrderCancelledLocally(orderId);
  const cancelToken = ++guestOrderSessionToken;
  if (getPendingGuestOrderId() === String(orderId)) {
    clearPendingGuestOrderId();
  }
  stopGuestOrderStatusPolling();
  guestOrderCancelInProgress = true;

  const cancelButton = $("#guest-cancel-order") || $("#guest-cancel-rejected-order");
  const oldCancelText = cancelButton?.textContent || "Cancelar pedido";
  if (cancelButton) {
    cancelButton.disabled = true;
    cancelButton.textContent = "Cancelando pedido...";
  }

  let lastError = null;
  let success = false;
  for (let attempt = 0; attempt < 2 && !success; attempt++) {
    try {
      const accessToken = guestAccessToken;
      const cancelArgs = accessToken ? { p_order_id: orderId, p_access_token: accessToken } : { p_order_id: orderId };
      const result = await supabaseClient.rpc("cancel_guest_order", cancelArgs);
      if (!result?.error && result?.data?.success !== false) {
        success = true;
        break;
      }
      lastError = result?.error || new Error(result?.data?.message || "Não foi possível cancelar o pedido.");
    } catch (rpcError) {
      lastError = rpcError;
    }
    if (!success && attempt === 0) await new Promise(resolve => setTimeout(resolve, 500));
  }

  if (cancelToken === guestOrderSessionToken) guestOrderCancelInProgress = false;

  if (!success) {
    console.error("cancel_guest_order:", lastError);
    unmarkGuestOrderCancelledLocally(orderId);
    setPendingGuestOrderId(orderId, guestAccessToken);
    if (cancelButton) {
      cancelButton.disabled = false;
      cancelButton.textContent = oldCancelText;
    }
    setMessage($("#guest-order-message"), "Não foi possível confirmar o cancelamento. Seus produtos continuam preservados; tente novamente ou fale com a loja.", "error");
    if (!silent) toast("Não foi possível cancelar o pedido. O carrinho foi preservado.", "error");
    return false;
  }

  // O registro administrativo permanece no banco como cancelado. A sessão visual
  // desta aba é encerrada e não pode restaurar o painel antigo.
  dismissGuestOrderFlow(orderId);
  // Só devolve os produtos depois que o Supabase confirmar o cancelamento.
  restoreCancelledCart(orderId);
  closePanel($("#checkout-section"));
  if (!silent) toast("Pedido cancelado. Seus produtos voltaram ao carrinho.");
  return true;
}

async function requestGuestPaymentVerification(orderId) {
  const button=$("#guest-payment-done"), message=$("#guest-order-message");
  if(button){button.disabled=true;button.textContent="Enviando aviso...";}
  const accessToken=getPendingGuestOrderAccessToken(orderId);
  const args=accessToken?{p_order_id:orderId,p_access_token:accessToken}:{p_order_id:orderId};
  const {data,error}=await supabaseClient.rpc("request_guest_payment_verification",args);
  if(error||data?.success===false){
    console.error("request_guest_payment_verification:",error);
    if(button){button.disabled=false;button.textContent="Realizei o pagamento";}
    return setMessage(message,data?.message||error?.message||"Não foi possível avisar a loja. Tente novamente.","error");
  }
  updateGuestOrderAction(orderId,"paid");
  if (button) { button.disabled = true; button.textContent = "Aviso enviado"; button.style.opacity = "1"; button.style.cursor = "default"; }
  const reward = data?.reward;
  if (reward?.id) {
    renderGumboRewardCelebration(orderId, reward);
    return;
  }
  const count = Number(data?.current_count || 0);
  setMessage(message, `Aviso enviado! Sua compra entrou no Clube Gumbo. Progresso atual: ${count}/50. A loja ainda vai conferir o Pix.`, "success");
  toast("Compra registrada no Clube Gumbo!");
  await closeGuestCheckoutWhenActionsComplete(orderId);
}

function renderGumboRewardCelebration(orderId, reward) {
  const content = $("#checkout-section .checkout-content");
  if (!content) return;
  const labels = {10:"Primeira recompensa",20:"Recompensa superior",30:"Recompensa especial",40:"Recompensa premium",50:"Melhor recompensa"};
  const tier = Number(reward.tier);
  const image = reward.image_url ? `<img class="gumbo-reward-image" src="${escapeHtml(reward.image_url)}" alt="${escapeHtml(reward.item_name)}">` : `<div class="gumbo-reward-image gumbo-reward-placeholder">🎁</div>`;
  content.innerHTML = `<section class="gumbo-reward-celebration" aria-live="polite">
    <div class="gumbo-reward-sparkles" aria-hidden="true">✦　✧　✦　✧　✦</div>
    <p class="eyebrow">CLUBE GUMBO · RECOMPENSA DESBLOQUEADA</p>
    <h2>Parabéns! 💙</h2>
    <p>Você completou <strong>${tier} compras</strong> e desbloqueou:</p>
    <h3>${escapeHtml(labels[tier] || "Sua recompensa")}</h3>
    <div class="gumbo-reward-art">${image}</div>
    <strong class="gumbo-reward-name">${escapeHtml(reward.item_name)}</strong>
    ${reward.description ? `<p>${escapeHtml(reward.description)}</p>` : ""}
    <button type="button" class="primary-button full gumbo-reward-claim" id="gumbo-reward-claim" data-reward-id="${escapeHtml(reward.id)}" data-order-id="${escapeHtml(orderId)}">🎁 Resgatar meu brinde</button>
    <p class="checkout-help" id="gumbo-reward-status">Sua recompensa já está reservada para você.</p>
  </section>`;
  $("#gumbo-reward-claim")?.addEventListener("click", async event => {
    const btn = event.currentTarget;
    btn.disabled = true; btn.textContent = "Registrando resgate...";
    const token = getPendingGuestOrderAccessToken(orderId);
    const {data,error} = await supabaseClient.rpc("redeem_gumbo_gift", {p_reward_id:reward.id,p_order_id:orderId,p_access_token:token});
    if (error || data?.success === false) {
      btn.disabled = false; btn.textContent = "🎁 Resgatar meu brinde";
      setMessage($("#gumbo-reward-status"), error?.message || "Não foi possível registrar o resgate. Tente novamente.", "error");
      return;
    }
    btn.textContent = "✓ Brinde resgatado!";
    setMessage($("#gumbo-reward-status"), `Resgate registrado: ${data.item_name}. A Gumbo Store recebeu sua notificação!`, "success");
  });
}

function renderGuestWaitingPanel(orderId, queuePosition = null) {
  const content = $("#checkout-section .checkout-content");
  if (!content) return;
  const orderShort = String(orderId).slice(0, 8).toUpperCase();
  content.innerHTML = `
    <div class="checkout-success-card guest-status-panel" data-order-id="${escapeHtml(orderId)}" style="padding:24px;text-align:center;">
      <div style="font-size:42px;margin-bottom:10px;">⏳</div>
      <p class="eyebrow">VERIFICANDO PAGAMENTO</p>
      <h2 style="margin:8px 0;">Aguardando atendimento</h2>
      <p>Recebemos seu aviso. A loja vai conferir se o Pix entrou corretamente.</p>
      <div class="checkout-queue-preview confirmed" id="guest-waiting-queue">
        <strong>📋 Sua posição atual na fila: <span>#${Number.isFinite(queuePosition) && queuePosition > 0 ? queuePosition : "..."}</span></strong>
        <small>A posição muda conforme pedidos anteriores são concluídos e novos pedidos entram.</small>
      </div>
      <details class="checkout-collapsible">
        <summary>⏳ O que acontece agora? <span>Saiba mais</span></summary>
        <p>Quando a loja confirmar o pagamento, esta aba será atualizada automaticamente.</p>
      </details>
      <button type="button" class="secondary-button full" id="payment-copy-order-button" style="margin-top:10px;">📋 Copiar pedido para enviar no TikTok</button>
      <button type="button" class="secondary-button full" id="guest-finish" style="margin-top:8px;">Fechar</button>
      <p class="checkout-message" id="guest-order-message" aria-live="polite"></p>
    </div>`;
  resetPanelScroll($("#checkout-section"));
  $("#payment-copy-order-button")?.addEventListener("click", () => copyGuestOrderMessage(orderId));
  $("#guest-finish")?.addEventListener("click", () => {
    // Fechar é apenas ocultar a tela: o pedido continua salvo e será recuperado
    // automaticamente ao voltar/atualizar, ou quando o status mudar no admin.
    closePanel($("#checkout-section"));
  });
}

function renderGuestPaymentRejectedPanel(orderId, reason = "O pagamento não foi localizado.", total = 0) {
  const content = $("#checkout-section .checkout-content");
  if (!content) return;
  content.innerHTML = `
    <div class="checkout-success-card guest-status-panel" data-order-id="${escapeHtml(orderId)}" style="padding:24px;text-align:center;">
      <div style="font-size:42px;margin-bottom:10px;">⚠️</div>
      <p class="eyebrow">PAGAMENTO NÃO RECEBIDO</p>
      <h2 style="margin:8px 0;">Precisamos do Pix para fazer a entrega</h2>
      <div class="checkout-total guest-pix-amount" style="margin:18px 0;"><span>Valor do Pix</span><strong>${money(Number(total) || 0)}</strong></div>
      <p>${escapeHtml(reason)}</p>
      <details class="checkout-collapsible">
        <summary>💳 Como realizar o pagamento? <span>Saiba mais</span></summary>
        <p>Confira o valor e use a chave ou o QR Code abaixo para realizar o pagamento.</p>
      </details>
      <div class="pix-visual pix-gumbo-frame" aria-label="QR Code Pix">
        <div class="pix-qr-shell"><img src="pix-qr.png" alt="QR Code para pagamento via Pix" class="pix-qr" width="260" height="260"></div>
      </div>
      <div class="pix-key-box"><span class="pix-key-label">Chave Pix</span><div class="pix-key-row"><strong class="pix-key-value">${escapeHtml(storeSettings.pix_key || "Pix indisponível")}</strong><button type="button" class="secondary-button" id="copy-pix-key-rejected">▤ Copiar</button></div></div>
      <div class="proof-upload-box" style="text-align:left;margin:16px 0;">
        <strong>📷 Já fez o Pix? Envie o comprovante</strong>
        <p>Se você já realizou o pagamento, escolha a imagem do comprovante na galeria e envie aqui. Depois toque em “Já fiz o Pix — verificar pagamento”.</p>
        <input type="file" id="guest-proof-file" accept="image/*" class="proof-file-input">
        <div id="guest-proof-preview" style="margin-top:10px;"></div>
        <button type="button" class="secondary-button full" id="guest-proof-send" style="margin-top:10px;">Enviar comprovante</button>
        <p class="checkout-message" id="guest-proof-message" aria-live="polite"></p>
      </div>
      <button type="button" class="primary-button full" id="guest-payment-done" disabled style="margin-top:8px;opacity:.55;">Já fiz o Pix — verificar pagamento</button>
      <details class="checkout-collapsible">
        <summary>⚠️ Atenção antes de cancelar <span>Saiba mais</span></summary>
        <p>Se não pretende continuar com este pedido, use a opção de cancelamento enquanto ela estiver disponível. Depois do envio do comprovante, solicite a verificação do pagamento.</p>
      </details>
      <button type="button" class="secondary-button full" id="guest-cancel-rejected-order" style="margin-top:10px;border-color:#d9534f;color:#d9534f;">❌ Não vou pagar — cancelar pedido</button>
      <button type="button" class="secondary-button full" id="guest-finish" style="margin-top:8px;">Fechar</button>
    </div>`;
  $("#copy-pix-key-rejected")?.addEventListener("click", copyPixKey);
  bindGuestProofControls(orderId);
  $("#guest-cancel-rejected-order")?.addEventListener("click", () => cancelGuestOrder(orderId));
  $("#guest-finish")?.addEventListener("click", () => handleGuestPixExit());
}

async function uploadGuestPaymentProof(orderId) {
  const input = $("#guest-proof-file");
  const message = $("#guest-proof-message");
  const button = $("#guest-proof-send");
  const file = input?.files?.[0];
  if (!file) return setMessage(message, "Escolha uma imagem primeiro.", "error");

  const ext = (file.name.split(".").pop() || "").toLowerCase();
  const mimeByExt = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    gif: "image/gif", heic: "image/heic", heif: "image/heif"
  };
  const allowedExt = Object.keys(mimeByExt);
  if (!(file.type.startsWith("image/") || (!file.type && allowedExt.includes(ext)))) {
    return setMessage(message, "Formato não aceito. Use JPG, PNG, WEBP, GIF ou HEIC/HEIF.", "error");
  }
  if (!allowedExt.includes(ext)) {
    return setMessage(message, "Formato não aceito. Salve a imagem como JPG ou PNG e tente novamente.", "error");
  }
  if (file.size > 10 * 1024 * 1024) return setMessage(message, "A imagem precisa ter no máximo 10 MB.", "error");

  if (button) { button.disabled = true; button.textContent = "Enviando..."; }
  const contentType = file.type.startsWith("image/") ? file.type : mimeByExt[ext];
  const accessToken = getPendingGuestOrderAccessToken(orderId);
  const fileName = `${Date.now()}-${(globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2))}.${ext}`;
  const path = accessToken ? `${orderId}/${accessToken}/${fileName}` : `${orderId}/${fileName}`;
  try {
    const { error: uploadError } = await supabaseClient.storage.from("payment-proofs").upload(path, file, {
      contentType,
      upsert: false,
      cacheControl: "3600"
    });
    if (uploadError) {
      console.error("payment-proofs upload:", uploadError);
      const detail = uploadError.message || "erro não identificado";
      const hint = /bucket|not found/i.test(detail)
        ? " O armazenamento payment-proofs precisa existir no Supabase."
        : /row-level security|policy|permission|unauthorized|forbidden/i.test(detail)
          ? " A política de Storage do Supabase pode estar bloqueando o envio."
          : " Confira a conexão e tente novamente.";
      return setMessage(message, `Não foi possível enviar a imagem: ${detail}.${hint}`, "error");
    }

    const proofArgs = { p_order_id: orderId, p_proof_path: path };
    if (accessToken) proofArgs.p_access_token = accessToken;
    const { error: saveError } = await supabaseClient.rpc("submit_guest_payment_proof", proofArgs);
    if (saveError) {
      console.error("submit_guest_payment_proof:", saveError);
      await supabaseClient.storage.from("payment-proofs").remove([path]);
      const detail = saveError.message || "não foi possível vincular o arquivo ao pedido";
      return setMessage(message, `A imagem chegou ao armazenamento, mas não foi vinculada ao pedido: ${detail}`, "error");
    }

    if (button) { button.disabled = true; button.textContent = "Comprovante enviado ✓"; }
    if (input) input.disabled = true;
    try {
      const snapshot = JSON.parse(sessionStorage.getItem("gumbo-cancel-cart-snapshot") || "null");
      if (snapshot?.orderId === String(orderId)) sessionStorage.removeItem("gumbo-cancel-cart-snapshot");
    } catch (_) {}
    const done = $("#guest-payment-done");
    if (done) { done.disabled = false; done.style.opacity = "1"; done.textContent = "Já fiz o Pix — verificar pagamento"; }
    const cancel = $("#guest-cancel-order") || $("#guest-cancel-rejected-order");
    if (cancel) {
      cancel.disabled = true;
      cancel.textContent = "Cancelamento indisponível após envio do comprovante";
      cancel.style.opacity = ".55";
      cancel.style.cursor = "not-allowed";
      cancel.title = "Depois de enviar o comprovante, solicite a verificação do pagamento.";
    }
    setMessage(message, "Comprovante enviado e imagem salva. Agora toque em “Já fiz o Pix — verificar pagamento”. O cancelamento foi bloqueado nesta etapa.", "success");
  } catch (error) {
    console.error("Erro inesperado ao enviar comprovante:", error);
    setMessage(message, `O envio foi interrompido: ${error?.message || "falha de conexão"}. Confira a internet e tente novamente.`, "error");
  } finally {
    if (button && button.textContent === "Enviando...") {
      button.disabled = false;
      button.textContent = "Enviar comprovante";
    }
  }
}

async function renderGuestDeliveryPanel(order) {
  setPendingGuestOrderId(order.id);
  const content = $("#checkout-section .checkout-content");
  if (!content) return;
  const orderShort = String(order.id).slice(0, 8).toUpperCase();
  let isMm2 = order.delivery_game === "mm2";
  let serverUrl = "";
  const accessToken = getPendingGuestOrderAccessToken(order.id);
  if (accessToken && (isMm2 || !order.delivery_game)) {
    try {
      const { data: linkData, error: linkError } = await supabaseClient.rpc("get_guest_order_delivery_link", { p_order_id: order.id, p_access_token: accessToken });
      if (linkError) console.warn("Não foi possível carregar o link privado MM2:", linkError.message);
      else if (linkData?.success === true) { isMm2 = true; serverUrl = String(linkData.url || ""); }
    } catch (linkError) { console.warn("Falha ao carregar o link privado MM2:", linkError); }
  }
  const deliveryTitle = "🗡️ ENTREGA MURDER MYSTERY 2";
  const deliveryInstructions = isMm2
    ? (serverUrl ? `<a class="checkout-server-link" href="${escapeHtml(serverUrl)}" target="_blank" rel="noopener noreferrer">Entrar no servidor privado MM2 ↗</a><p style="margin-top:10px;">Abra o Roblox pelo link acima e aguarde as instruções da loja para concluir a entrega.</p>` : `<p>O link do servidor não foi recuperado nesta sessão. Entre em contato com o suporte antes de realizar qualquer outra ação.</p>`)
    : `<p>Use o perfil do bot de entrega da Gumbo Store para continuar. ${storeSettings.delivery_bot_url ? `<a class="checkout-server-link" href="${escapeHtml(storeSettings.delivery_bot_url)}" target="_blank" rel="noopener noreferrer">Abrir bot de entrega ↗</a>` : "O link do bot não está configurado; fale com o suporte."}</p><div><strong>🤖 Bot de entrega:</strong> ${escapeHtml(order.delivery_bot_username || "Não configurado")}</div>`;
  content.innerHTML = `
    <div class="checkout-success-card guest-status-panel" data-order-id="${escapeHtml(order.id)}" style="padding:24px;text-align:center;">
      <div style="font-size:42px;margin-bottom:10px;">${isMm2 ? "🗡️" : "🔨"}</div>
      <p class="eyebrow">${deliveryTitle}</p>
      <h2 style="margin:8px 0;">Pagamento confirmado ✓</h2>
      <p>Pagamento confirmado. Siga as orientações abaixo para receber seu item.</p>
      <div class="guest-delivery-data" style="text-align:left;margin:18px 0;padding:16px;border:1px solid rgba(95,205,219,.2);border-radius:16px;background:rgba(6,26,34,.7);">
        <div><strong>👤 Usuário Roblox:</strong> ${escapeHtml(order.delivery_username || "Não informado")}</div>
        <div style="margin-top:10px;"><strong>📦 Pedido:</strong> #${escapeHtml(orderShort)}</div>
        ${deliveryInstructions}
      </div>
      <button type="button" class="secondary-button full" id="guest-finish" style="margin-top:8px;">Fechar</button>
    </div>`;
  resetPanelScroll($("#checkout-section"));
  $("#guest-finish")?.addEventListener("click", () => {
    // Oculta somente a tela. O pedido permanece recuperável até a entrega real.
    closePanel($("#checkout-section"));
  });
  // Continue checking the order while the delivery panel is open, so an admin
  // marking it as delivered opens the review automatically without a refresh.
  if (!guestOrderStatusTimer) startGuestOrderStatusPolling(order.id);
}

let guestOrderStatusTimer = null;
let guestOrderCancelInProgress = false;
let guestOrderSessionToken = 0;
let guestOrderRestoreInFlight = null;
let guestOrderLastRestoreAt = 0;
let guestOrderPollInFlight = false;

function stopGuestOrderStatusPolling() {
  if (guestOrderStatusTimer) {
    clearInterval(guestOrderStatusTimer);
    guestOrderStatusTimer = null;
  }
}

async function pollGuestOrderStatus(orderId) {
  const requestToken = guestOrderSessionToken;
  if (guestOrderPollInFlight || guestOrderCancelInProgress || !isCurrentGuestOrder(orderId)) return;
  guestOrderPollInFlight = true;
  let result;
  try {
    const accessToken = getPendingGuestOrderAccessToken(orderId);
    const statusArgs = accessToken ? { p_order_id: orderId, p_access_token: accessToken } : { p_order_id: orderId };
    result = await supabaseClient.rpc("get_guest_order_status", statusArgs);
  } catch (requestError) {
    console.warn("Falha temporária ao consultar o pedido; a recuperação tentará novamente:", requestError);
    return;
  } finally {
    guestOrderPollInFlight = false;
  }
  const { data, error } = result || {};
  // Uma resposta antiga nunca pode reabrir o checkout depois de cancelar ou iniciar outro pedido.
  if (requestToken !== guestOrderSessionToken || guestOrderCancelInProgress || !isCurrentGuestOrder(orderId) || wasGuestOrderFlowDismissed(orderId)) return;
  if (error) { console.error("get_guest_order_status:", error); return; }
  if (!data?.found) {
    // Não apague um pedido/token válido por uma resposta vazia transitória ou
    // por incompatibilidade temporária de schema durante a atualização.
    if (getPendingGuestOrderAccessToken(orderId)) {
      console.warn("O pedido com token ainda não pôde ser localizado; a recuperação será tentada novamente.");
      return;
    }
    clearPendingGuestOrderId();
    stopGuestOrderStatusPolling();
    return;
  }
  const status = String(data.status || "");
  if (status === "payment_confirmed" || status === "awaiting_delivery") {
    let deliveryMeta = {};
    try {
      const savedMeta = JSON.parse(sessionStorage.getItem("gumbo-order-delivery-meta") || "null");
      if (savedMeta?.orderId === String(orderId)) {
        deliveryMeta = savedMeta.game === "mm2" ? { delivery_game: "mm2" } : { delivery_game: "ftf" };
        sessionStorage.removeItem("gumbo-order-delivery-meta");
      }
      const snapshot = JSON.parse(sessionStorage.getItem("gumbo-cancel-cart-snapshot") || "null");
      if (snapshot?.orderId === String(orderId)) {
        const snapshotItems = Array.isArray(snapshot.items) ? snapshot.items : [];
        const mm2Item = snapshotItems.find(item => item.game === "mm2");
        if (!deliveryMeta.delivery_game) deliveryMeta = mm2Item ? { delivery_game: "mm2" } : { delivery_game: "ftf" };
        sessionStorage.removeItem("gumbo-cancel-cart-snapshot");
      }
    } catch (_) {}
    const currentDeliveryPanel = $("#checkout-section .guest-status-panel");
    const sameDeliveryOrder = currentDeliveryPanel?.dataset.orderId === String(orderId)
      && Boolean($("#guest-finish"));
    if (!sameDeliveryOrder) {
      renderGuestDeliveryPanel({ ...data, ...deliveryMeta, id: orderId, status });
      openPanel($("#checkout-section"));
      toast("Pagamento confirmado! A entrega será iniciada pela loja.");
    }
    return;
  }
  if (status === "payment_rejected") {
    // Não recrie o painel a cada consulta: isso apaga o arquivo selecionado no celular.
    const rejectedPanel = $("#checkout-section .guest-status-panel");
    const sameRejectedOrder = rejectedPanel?.dataset.orderId === String(orderId)
      && Boolean($("#guest-proof-file"));
    if (!sameRejectedOrder) {
      renderGuestPaymentRejectedPanel(orderId, data.rejection_reason || "O Pix ainda não foi localizado pela loja.", Number(data.total) || 0);
      openPanel($("#checkout-section"));
    }
    return;
  }
  if (status === "delivered") {
    stopGuestOrderStatusPolling();
    renderGuestDeliveredPanel(data, true);
    return;
  }
  const queue = Number(data.queue_position);
  const queueEl = $("#guest-waiting-queue");
  if (queueEl && Number.isFinite(queue) && queue > 0) {
    queueEl.innerHTML = `<strong>📋 Sua posição atual na fila: <span>#${queue}</span></strong><small>A posição muda conforme pedidos anteriores são concluídos e novos pedidos entram.</small>`;
  }
}

function startGuestOrderStatusPolling(orderId) {
  stopGuestOrderStatusPolling();
  pollGuestOrderStatus(orderId);
  guestOrderStatusTimer = window.setInterval(() => {
    pollGuestOrderStatus(orderId);
  }, 5000);
}

// Se o navegador suspender consultas em segundo plano, verifica a entrega assim
// que o cliente voltar à loja. Pedidos novos usam o token privado no RPC.
let gumboResumeSyncInFlight = null;
let gumboResumeLastSyncAt = 0;
function resumeGumboSession(reason = "return") {
  if (document.visibilityState === "hidden") return;
  trackStorePresence(true);
  const pendingId = getPendingGuestOrderId();
  if (pendingId) restoreGuestOrderStatus({ force: true, reason });
  // Alguns navegadores disparam focus, pageshow e visibilitychange juntos.
  // Agrupamos esses eventos para não disparar várias consultas concorrentes.
  const now = Date.now();
  if (typeof loadGumboAds === "function" && !gumboResumeSyncInFlight && now - gumboResumeLastSyncAt > 2500) {
    gumboResumeLastSyncAt = now;
    gumboResumeSyncInFlight = runStartupTask("sincronizar anúncios ao retornar", () => loadGumboAds(), 7000)
      .finally(() => { gumboResumeSyncInFlight = null; });
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") resumeGumboSession("visibility");
});
window.addEventListener("pageshow", () => resumeGumboSession("pageshow"));
window.addEventListener("focus", () => resumeGumboSession("focus"));
window.addEventListener("online", () => resumeGumboSession("online"));

async function restoreGuestOrderStatus({ force = false, reason = "startup" } = {}) {
  if (guestOrderRestoreInFlight) return guestOrderRestoreInFlight;
  const now = Date.now();
  if (!force && now - guestOrderLastRestoreAt < 2500) return;
  guestOrderLastRestoreAt = now;
  const restoreToken = guestOrderSessionToken;
  const orderId = getPendingGuestOrderId();
  if (!orderId || wasGuestOrderCancelledLocally(orderId) || wasGuestOrderFlowDismissed(orderId)) {
    if (orderId && (wasGuestOrderCancelledLocally(orderId) || wasGuestOrderFlowDismissed(orderId))) clearPendingGuestOrderId();
    return;
  }
  guestOrderRestoreInFlight = (async () => {
    let result;
    try {
      const accessToken = getPendingGuestOrderAccessToken(orderId);
      const statusArgs = accessToken ? { p_order_id: orderId, p_access_token: accessToken } : { p_order_id: orderId };
      result = await supabaseClient.rpc("get_guest_order_status", statusArgs);
    } catch (requestError) {
      console.warn(`Não foi possível recuperar o pedido (${reason}); será tentado novamente:`, requestError);
      return;
    }
    const { data, error } = result || {};
    if (restoreToken !== guestOrderSessionToken || !isCurrentGuestOrder(orderId)) return;
    // Não apagamos o identificador em erro de rede ou resposta incompleta:
    // isso evita perder um pedido pago só porque o cliente voltou sem conexão.
    if (error || !data?.found) {
      if (error) console.warn("RPC de recuperação do pedido indisponível:", error);
      return;
    }
    const status = String(data.status || "");
  if (status === "awaiting_payment") {
    // Sair do site não significa desistir da compra. Restaura o PIX com o total
    // registrado no pedido e mantém a consulta do status ativa.
    renderGuestPixPanel(orderId, Number(data.total) || 0, Number(data.queue_position) || null);
    openPanel($("#checkout-section"));
    startGuestOrderStatusPolling(orderId);
    return;
  }
  if (["cancelled", "canceled", "payment_cancelled"].includes(status)) {
    clearPendingGuestOrderId();
    return;
  }
  if (status === "delivered") {
    try {
      const snapshot = JSON.parse(sessionStorage.getItem("gumbo-cancel-cart-snapshot") || "null");
      if (snapshot?.orderId === String(orderId)) sessionStorage.removeItem("gumbo-cancel-cart-snapshot");
    } catch (_) {}
    if (await guestHasReview(orderId)) { clearPendingGuestOrderId(orderId); return; }
    renderGuestDeliveredPanel(data, true);
    return;
  }
  if (status === "payment_confirmed" || status === "awaiting_delivery") {
    let deliveryMeta = {};
    try {
      const savedMeta = JSON.parse(sessionStorage.getItem("gumbo-order-delivery-meta") || "null");
      if (savedMeta?.orderId === String(orderId)) {
        deliveryMeta = savedMeta.game === "mm2" ? { delivery_game: "mm2" } : { delivery_game: "ftf" };
        sessionStorage.removeItem("gumbo-order-delivery-meta");
      }
      const snapshot = JSON.parse(sessionStorage.getItem("gumbo-cancel-cart-snapshot") || "null");
      if (snapshot?.orderId === String(orderId)) {
        const snapshotItems = Array.isArray(snapshot.items) ? snapshot.items : [];
        const mm2Item = snapshotItems.find(item => item.game === "mm2");
        if (!deliveryMeta.delivery_game) deliveryMeta = mm2Item ? { delivery_game: "mm2" } : { delivery_game: "ftf" };
        sessionStorage.removeItem("gumbo-cancel-cart-snapshot");
      }
    } catch (_) {}
    renderGuestDeliveryPanel({ ...data, ...deliveryMeta });
    openPanel($("#checkout-section"));
    return;
  }
  if (status === "awaiting_verification") {
    // O aviso de pagamento já foi registrado no banco. Não reabrir o painel
    // antigo "Aguardando atendimento" ao entrar ou atualizar o site.
    // O pedido continua visível no administrativo e a sessão local é encerrada.
    dismissGuestOrderFlow(orderId);
    clearPendingGuestOrderId(orderId);
    return;
  }
  if (status === "payment_rejected") {
    renderGuestPaymentRejectedPanel(orderId, data.rejection_reason || "O Pix ainda não foi localizado pela loja.", Number(data.total) || 0);
    openPanel($("#checkout-section"));
    startGuestOrderStatusPolling(orderId);
  }
  })();
  try {
    await guestOrderRestoreInFlight;
  } finally {
    guestOrderRestoreInFlight = null;
  }
}

function copyPixKey() {
  const key = storeSettings.pix_key;
  if (!key) return toast("A chave Pix não está disponível.");
  navigator.clipboard?.writeText(key).then(() => toast("Chave Pix copiada.")).catch(() => toast("Não foi possível copiar."));
}

async function guestHasReview(orderId) {
  const accessToken = getPendingGuestOrderAccessToken(orderId);
  const reviewStatusArgs = accessToken ? { p_order_id: orderId, p_access_token: accessToken } : { p_order_id: orderId };
  const { data, error } = await supabaseClient.rpc("get_guest_review_status", reviewStatusArgs);
  if (error) {
    console.error("get_guest_review_status:", error);
    return false;
  }
  return Boolean(data?.has_review);
}

const REVIEW_AVATARS = [
  "review-avatar-1.jpg",
  "review-avatar-2.jpg",
  "review-avatar-3.jpg",
  "review-avatar-4.jpg",
  "review-avatar-5.jpg",
  "review-avatar-6.jpg",
  "review-avatar-7.jpg",
  "review-avatar-8.jpg",
  "review-avatar-9.jpg",
  "review-avatar-10.jpg",
  "review-avatar-11.jpg",
  "review-avatar-12.jpg",
  "review-avatar-13.jpg",
  "review-avatar-14.jpg",
  "review-avatar-15.jpg",
  "review-avatar-16.jpg",
  "review-avatar-17.jpg",
  "review-avatar-18.jpg",
  "review-avatar-19.jpg",
  "review-avatar-20.jpg",
  "review-avatar-21.jpg",
  "review-avatar-22.jpg"
];

function reviewAvatarForId(id) {
  const value = String(id || "");
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
  return REVIEW_AVATARS[Math.abs(hash) % REVIEW_AVATARS.length];
}

function ensureGuestReviewModal() {
  let modal = $("#guest-review-modal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.className = "modal-shell hidden";
  modal.id = "guest-review-modal";
  modal.setAttribute("aria-hidden", "true");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.innerHTML = `
    <div class="modal-backdrop" id="guest-review-backdrop"></div>
    <div class="modal-card review-modal-card guest-review-modal-card">
      <div class="modal-header">
        <div>
          <p class="eyebrow">GUMBO STORE ♡</p>
          <h2>Um carinho em forma de avaliação</h2>
        </div>
        
      </div>
      <div class="checkout-content guest-review-content">
        <div class="guest-review-hero">
          <p class="eyebrow">AVALIAÇÃO PÚBLICA</p>
          <h3>Gostou da sua experiência? <span aria-hidden="true">🤍</span></h3>
          <p>Sua opinião é muito importante para nós. Cada pedido ajuda esse pequeno negócio a crescer e realizar sonhos. Obrigado por fazer parte dessa história! 🤍</p>
          <small id="guest-review-delivered-at">Sua avaliação será analisada antes de aparecer publicamente.</small>
        </div>
        <form id="guest-review-form" class="guest-review-form">
          <fieldset class="guest-review-stars-field">
            <legend class="field-label-icon">Como você avalia sua experiência?</legend>
            <input type="hidden" id="guest-review-rating" value="">
            <div class="guest-review-stars" role="group" aria-label="Escolha de 1 a 5 estrelas">
              ${[1,2,3,4,5].map(value => `<button type="button" class="guest-review-star" data-rating="${value}" aria-label="${value} ${value === 1 ? 'estrela' : 'estrelas'}" aria-pressed="false">★</button>`).join("")}
            </div>
            <p class="guest-review-star-hint" id="guest-review-star-hint">Toque nas estrelinhas para escolher sua nota 🤍</p>
          </fieldset>
          <label><span class="field-label-icon">@ Seu usuário do TikTok</span>
            <input id="guest-review-tiktok" type="text" maxlength="40" placeholder="@seuusuario" autocomplete="off" required>
          </label>
          <label><span class="field-label-icon">♡ Conte sua experiência</span>
            <textarea id="guest-review-text" rows="4" minlength="3" maxlength="1000" placeholder="Conte pra gente o que achou. Sua opinião é muito valiosa! 🤍" required></textarea>
            <small class="guest-review-required-note">Para enviar, escolha as estrelas e escreva um comentário. Se preferir, você pode sair sem avaliar.</small>
          </label>
          <p class="checkout-message" id="guest-review-message" aria-live="polite"></p>
          <button type="submit" class="primary-button full">Enviar avaliação 🤍</button>
          <button type="button" class="secondary-button full" id="guest-review-skip">Sair</button>
        </form>
        <p class="guest-review-thanks">Muito obrigado por apoiar nosso sonho. Você faz toda a diferença! <span>♡</span><br><em>Com carinho, GUMBO STORE 💙</em></p>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const dismissReview = () => {
    const form = $("#guest-review-form");
    const orderId = form?.dataset.orderId;
    if (orderId) dismissGuestOrderFlow(orderId);
    else {
      clearPendingGuestOrderId();
      guestOrderSessionToken += 1;
      guestOrderCancelInProgress = false;
      stopGuestOrderStatusPolling();
    }
    closePanel(modal);
  };
  $("#guest-review-skip")?.addEventListener("click", dismissReview);
  $("#guest-review-backdrop")?.addEventListener("click", dismissReview);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && modal.classList.contains("open")) dismissReview();
  });
  $$("#guest-review-modal .guest-review-star").forEach(star => star.addEventListener("click", () => setGuestReviewRating(Number(star.dataset.rating))));
  $("#guest-review-form")?.addEventListener("submit", submitGuestReview);
  return modal;
}

function setGuestReviewRating(rating) {
  const value = Math.max(0, Math.min(5, Number(rating) || 0));
  const input = $("#guest-review-rating");
  const hint = $("#guest-review-star-hint");
  if (input) input.value = value ? String(value) : "";
  $$("#guest-review-modal .guest-review-star").forEach(star => {
    const active = Number(star.dataset.rating) <= value;
    star.classList.toggle("is-filled", active);
    star.setAttribute("aria-pressed", String(Number(star.dataset.rating) === value));
  });
  if (hint) hint.textContent = value ? `${value} de 5 estrelas — obrigado por nos contar! 🤍` : "Toque nas estrelinhas para escolher sua nota 🤍";
}

function renderGuestDeliveredPanel(order, autoOpen = false) {
  setPendingGuestOrderId(order.id);
  const modal = ensureGuestReviewModal();
  const when = $("#guest-review-delivered-at");
  if (when) when.textContent = `Entrega concluída em ${order.delivered_at ? formatDate(order.delivered_at) : "data registrada"}`;
  const form = $("#guest-review-form");
  if (form) {
    form.dataset.orderId = String(order.id);
    const username = $("#guest-review-tiktok");
    const ratingInput = $("#guest-review-rating");
    const textInput = $("#guest-review-text");
    if (username) username.value = "";
    if (ratingInput) ratingInput.value = "";
    if (textInput) textInput.value = "";
    setGuestReviewRating(0);
  }
  const dismissed = wasGuestOrderFlowDismissed(order.id);
  if (autoOpen && !dismissed) openPanel(modal);
}
async function openGuestReviewPanel(order) {
  if (await guestHasReview(order.id)) {
    clearPendingGuestOrderId();
    toast("Você já avaliou este pedido.");
    return;
  }
  // Se o cliente já pulou a avaliação deste pedido, não reabra o convite.
  renderGuestDeliveredPanel(order, true);
}

async function submitGuestReview(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const tiktokUsername = normalizeTikTokUsername($("#guest-review-tiktok")?.value);
  const rating = Number($("#guest-review-rating")?.value || 0);
  const textValue = normalizeText($("#guest-review-text")?.value);
  const message = $("#guest-review-message");

  if (!tiktokUsername || !/^[a-zA-Z0-9._]{2,24}$/.test(tiktokUsername)) return setMessage(message, "Informe um @ válido do TikTok.", "error");
  if (!rating || rating < 1 || rating > 5) return setMessage(message, "Toque nas estrelinhas para escolher uma nota de 1 a 5.", "error");
  if (textValue.length < 3) return setMessage(message, "Escreva um comentário com pelo menos 3 caracteres.", "error");

  const button = form.querySelector('button[type="submit"]');
  if (button) { button.disabled = true; button.textContent = "Enviando..."; }

  const reviewArgs = {
    p_tiktok_username: tiktokUsername,
    p_rating: rating,
    p_text: textValue
  };
  const { data, error } = await supabaseClient.rpc("submit_public_review", reviewArgs);

  if (error || !data?.success) {
    console.error("submit_guest_review:", error || data);
    if (button) { button.disabled = false; button.textContent = "Enviar avaliação"; }
    return setMessage(message, error?.message || data?.message || "Não foi possível enviar a avaliação.", "error");
  }

  const orderId = form.dataset.orderId || "";
  if (orderId) {
    dismissGuestOrderFlow(orderId);
    localStorage.setItem(`thoune-review-submitted:${orderId}`, "1");
  }
  setMessage(message, "Avaliação enviada para análise. Obrigado! 💙", "success");
  if (button) { button.disabled = true; button.textContent = "Avaliação enviada ✓"; }
  // Fecha o painel automaticamente após o envio confirmado; a confirmação fica visível via toast.
  toast("Avaliação enviada para análise. Obrigado! 💙");
  closePanel($("#guest-review-modal"));
}


// Avaliações públicas: somente aprovadas, mais recentes primeiro.
async function loadPublicReviews() {
  const container = $("#reviews-grid");
  const empty = $("#reviews-empty");
  if (!container) return;
  const { data, count, error } = await supabaseClient
    .from("reviews")
    .select("id, rating, text, created_at, tiktok_username, tiktok_display_name, tiktok_profile_url, tiktok_avatar", { count: "exact" })
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(24);
  if (error) { console.error("Erro ao carregar avaliações:", error); return; }
  // O contador usa a mesma consulta e os mesmos filtros das avaliações exibidas.
  const reviewCountNumber = $("#public-review-count-number");
  if (reviewCountNumber) reviewCountNumber.textContent = String(count ?? data?.length ?? 0);
  if (!data?.length) { container.innerHTML = ""; setHidden(empty, false); return; }
  setHidden(empty, true);
  container.innerHTML = data.map(review => {
    const rating = Math.min(5, Math.max(1, Number(review.rating)||0));
    const username = review.tiktok_username ? `@${String(review.tiktok_username).replace(/^@/, "")}` : "Cliente Gumbo Store";
    const displayName = review.tiktok_display_name ? String(review.tiktok_display_name) : username;
    const avatar = `<img src="${reviewAvatarForId(review.id)}" alt="Mascote da Gumbo Store" loading="lazy">`;
    const profileLink = review.tiktok_profile_url || (review.tiktok_username ? `https://www.tiktok.com/@${encodeURIComponent(String(review.tiktok_username).replace(/^@/, ""))}` : "");
    const profileAction = profileLink ? `<a href="${escapeHtml(profileLink)}" target="_blank" rel="noopener noreferrer" class="review-tiktok-link">TikTok ↗</a>` : "";
    return `<article class="review-card"><div class="review-card-top"><div class="review-author"><span class="review-avatar">${avatar}</span><div><strong>${escapeHtml(displayName)}</strong><small>${escapeHtml(username)} · ${formatDate(review.created_at)} ${profileAction}</small></div></div><div class="review-rating" aria-label="${rating} de 5 estrelas">${"★".repeat(rating)}${"☆".repeat(5-rating)}</div></div><p class="review-text">${escapeHtml(review.text || "Sem comentário.")}</p></article>`;
  }).join("");
  setupReviewCarousel();
}

function setupReviewCarousel() {
  const container = $("#reviews-grid");
  if (!container) return;
  if (reviewCarouselTimer) window.clearInterval(reviewCarouselTimer);
  reviewCarouselTimer = null;
  reviewCarouselPaused = false;
  container.onmouseenter = () => { reviewCarouselPaused = true; };
  container.onmouseleave = () => { reviewCarouselPaused = false; };
  container.ontouchstart = () => { reviewCarouselPaused = true; };
  container.ontouchend = () => { window.setTimeout(() => { reviewCarouselPaused = false; }, 1800); };
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  reviewCarouselTimer = window.setInterval(() => {
    if (reviewCarouselPaused || container.children.length < 2) return;
    const card = container.querySelector(".review-card");
    if (!card) return;
    const step = card.getBoundingClientRect().width + parseFloat(getComputedStyle(container).columnGap || getComputedStyle(container).gap || "16");
    const max = container.scrollWidth - container.clientWidth;
    if (container.scrollLeft + step >= max - 8) container.scrollTo({ left: 0, behavior: "smooth" });
    else container.scrollBy({ left: step, behavior: "smooth" });
  }, 7000);
}

function setupSortControl() {
  const sortControl = $("#sort-control"), trigger = $("#sort-trigger"), options = $("#sort-options"), select = $("#sort-select");
  const labels = { popular:"Mais populares", low:"Menor preço", high:"Maior preço" };
  const close = () => { if (!options || !trigger) return; options.hidden = true; trigger.setAttribute("aria-expanded", "false"); sortControl?.classList.remove("is-open"); };
  trigger?.addEventListener("click", e => { e.preventDefault(); if (!options) return; const opening = options.hidden; options.hidden = !opening; trigger.setAttribute("aria-expanded", String(Boolean(opening))); sortControl?.classList.toggle("is-open", Boolean(opening)); });
  options?.querySelectorAll("[data-sort-value]").forEach(option => option.addEventListener("click", () => { const value=option.dataset.sortValue||"popular"; if(select) select.value=value; currentSort=value; if(trigger) trigger.textContent=labels[value]; options.querySelectorAll("[data-sort-value]").forEach(item=>item.classList.toggle("active", item===option)); close(); renderCatalog(); }));
  document.addEventListener("click", e => { if(sortControl && !sortControl.contains(e.target)) close(); });
}

function setupEvents() {
  $("#open-cart")?.addEventListener("click", openCart);
  $("#close-cart")?.addEventListener("click", closeCart);
  $("#close-cart-button")?.addEventListener("click", closeCart);
  $("#clear-cart-button")?.addEventListener("click", clearShoppingCart);
  $("#checkout-button")?.addEventListener("click", openCheckout);
  $("#close-checkout")?.addEventListener("click", () => { stopQueuePreviewPolling(); handleGuestPixExit(); });
  $("#checkout-backdrop")?.addEventListener("click", () => { stopQueuePreviewPolling(); handleGuestPixExit(); });
  $("#checkout-back")?.addEventListener("click", () => { stopQueuePreviewPolling(); handleGuestPixExit({ openCartAfter: true }); });
  $("#copy-pix-key-button")?.addEventListener("click", copyPixKey);
  $("#confirm-order-button")?.addEventListener("click", createGuestOrder);
  $("#close-product-modal")?.addEventListener("click", () => closePanel($("#product-modal")));
  $$('[data-close-product-modal]').forEach(b => b.addEventListener("click", () => closePanel($("#product-modal"))));
  $("#open-favorites-panel")?.addEventListener("click", () => { renderFavoritesPanel(); openPanel($("#favorites-panel")); });
  $("#close-favorites-panel")?.addEventListener("click", () => closePanel($("#favorites-panel")));
  $("#close-terms")?.addEventListener("click", () => closePanel($("#terms-modal")));
  $("#terms-backdrop")?.addEventListener("click", () => closePanel($("#terms-modal")));
  $$('[data-open-terms]').forEach(b => b.addEventListener("click", openTerms));
  $("#menu-toggle")?.addEventListener("click", () => { const nav=$("#mobile-nav"); const open=nav?.classList.toggle("open"); $("#menu-toggle")?.setAttribute("aria-expanded", String(Boolean(open))); });
  $$("#mobile-nav a").forEach(link => link.addEventListener("click", () => { $("#mobile-nav")?.classList.remove("open"); $("#menu-toggle")?.setAttribute("aria-expanded", "false"); }));
  $("#search-input")?.addEventListener("input", e => { currentSearch=normalizeText(e.target.value); renderCatalog(); });
  $("#sort-select")?.addEventListener("change", e => { currentSort=e.target.value; renderCatalog(); });
  $("#clear-search-button")?.addEventListener("click", resetCatalogFilters);
  $$("[data-game]").forEach(button => button.addEventListener("click", () => {
    const nextGame = "mm2";
    if (nextGame === currentGame) return;
    currentGame = nextGame;
    currentCategory = "Todas";
    currentEventFilter = "";
    $$("[data-game]").forEach(tab => { const active = tab === button; tab.classList.toggle("is-active", active); tab.setAttribute("aria-pressed", active ? "true" : "false"); });
    $$(".category").forEach(b => b.classList.toggle("active", b.dataset.category === "Todas"));
    $$(".event-filter-option").forEach(b => b.classList.toggle("active", !b.dataset.eventFilter));
    const eventSection = $("#event-sort-section"); if (eventSection) eventSection.hidden = currentGame === "mm2";
    $$(".event-filter-option").forEach(b => b.hidden = currentGame === "mm2");
    const rarityNames = currentGame === "mm2" ? ["Todas","Chroma","Unique","Ancient","Godly","Vintage","Legendary","Rare","Uncommon","Common"] : ["Todas","Lendária","Épica","Rara","Comum","Exclusiva","Atualização"];
    const categoryRow = $("#category-row");
    if (categoryRow) categoryRow.innerHTML = rarityNames.map((name,index) => `<button type="button" class="category ${index===0?"active":""}" data-category="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join("");
    $$(".category").forEach(category => category.addEventListener("click", () => { currentCategory=category.dataset.category||"Todas"; $$(".category").forEach(b=>b.classList.toggle("active",b===category)); renderCatalog(); }));
    const isMm2 = currentGame === "mm2";
    const search = $("#search-input"); if (search) search.placeholder = "Buscar faca, arma ou raridade...";
    const catalogTitle = $("#catalog-title"); if (catalogTitle) catalogTitle.textContent = "CATALOGO";
    const catalogSubtitle = $("#catalog-subtitle"); if (catalogSubtitle) catalogSubtitle.textContent = "Facas e armas de Murder Mystery 2.";
    const emptyTitle = $("#catalog-empty-title"); if (emptyTitle) emptyTitle.textContent = "Nenhum item encontrado";
    const loadingText = $("#catalog-loading-text"); if (loadingText) loadingText.textContent = "Carregando itens de Murder Mystery 2...";
    const welcomeSubtitle = $("#welcome-subtitle"); if (welcomeSubtitle) welcomeSubtitle.textContent = "Facas e armas para Murder Mystery 2.";
    renderCatalog();
  }));
  $$(".category").forEach(button => button.addEventListener("click", () => { currentCategory=button.dataset.category||"Todas"; $$(".category").forEach(b=>b.classList.toggle("active", b===button)); renderCatalog(); }));
  $$("[data-event-filter]").forEach(button => button.addEventListener("click", () => {
    currentEventFilter = button.dataset.eventFilter || "";
    $$(".event-filter-option").forEach(b => b.classList.toggle("active", b === button));
    const trigger = $("#sort-trigger");
    if (trigger && currentEventFilter) trigger.textContent = button.getAttribute("title") || "Evento";
    else if (trigger) trigger.textContent = currentSort === "low" ? "Menor preço" : currentSort === "high" ? "Maior preço" : "Mais populares";
    $("#sort-options")?.setAttribute("hidden", "");
    trigger?.setAttribute("aria-expanded", "false");
    $("#sort-control")?.classList.remove("is-open");
    renderCatalog();
  }));
  setupSortControl();
  const initialEventSection = $("#event-sort-section");
  if (initialEventSection) initialEventSection.hidden = true;
  $$(".event-filter-option").forEach(b => b.hidden = true);

  document.addEventListener("click", async event => {
    const add = event.target.closest("[data-product-add]");
    if (add) {
      const product = products.find(p => String(p.id) === String(add.dataset.productAdd));
      if (!product) return;
      const productGameCheck = "mm2";
      if (storeSettings[`catalog_enabled_${productGameCheck}`] === false) { toast("Este catálogo está temporariamente indisponível.", "error"); return; }
      const availableStock = Math.max(0, Math.floor((Number(product.stock) || 0) - (Number(product.stock_reserved) || 0)));
      if (product.out_of_stock || availableStock <= 0) {
        toast("Este produto está sem estoque no momento.", "error");
        return;
      }
      const cart=loadCart();
      const productGame = "mm2";
      if (cart.length && cart.some(item => (item.game || "mm2") !== productGame)) {
        toast("Seu carrinho só pode ter itens de um jogo por vez. Finalize ou limpe o carrinho antes de trocar de jogo.", "error");
        return;
      }
      const found=cart.find(i=>String(i.id)===String(product.id));
      if(found && found.qty >= availableStock) {
        toast(`Você já atingiu o limite disponível deste produto (${availableStock}).`, "error");
        return;
      }
      if(found) found.qty+=1;
      else cart.push({id:product.id,name:product.name,price:getProductPrice(product),original_price:Number(product.price)||0,discount_percent:getDiscountPercent(product),image:product.image||"",game:productGame,qty:1});
      localStorage.setItem("thoune-cart-v2", JSON.stringify(cart));
      syncCartUI(); toast("Item MM2 adicionado ao carrinho.");
      if (add.closest("#product-modal")) closePanel($("#product-modal"));
      return;
    }
    
  });


  document.addEventListener("keydown", e => { if(e.key === "Escape") { if ($("#checkout-section")?.classList.contains("open") && getPendingGuestOrderId()) { handleGuestPixExit(); } else { closeAllPanels(); } $("#mobile-nav")?.classList.remove("open"); } });
  $("#global-panel-backdrop")?.addEventListener("click", closeAllPanels);
}

window.addEventListener("error", e => console.error("Gumbo Store error:", e.error || e.message));
window.addEventListener("unhandledrejection", e => console.error("Gumbo Store promise error:", e.reason));

function updateWelcomeLoading(percent, label) {
  window.dispatchEvent(new CustomEvent("gumbo:loading-progress", {
    detail: { percent, label }
  }));
}

async function runStartupTask(label, task, timeoutMs = 9000) {
  let timeoutId;
  try {
    await Promise.race([
      Promise.resolve().then(task),
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => reject(new Error(`Tempo limite ao ${label}.`)), timeoutMs);
      })
    ]);
    return true;
  } catch (error) {
    console.warn(`A etapa de inicialização (${label}) falhou; a loja continuará carregando:`, error);
    return false;
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId);
  }
}

async function initialize() {
  try {
    updateWelcomeLoading(4, "PREPARANDO A GUMBO STORE...");
    initializeTheme();
    playOpeningEffect();
    setupEvents();
    startStorePresence();
    syncCartUI();

    updateWelcomeLoading(16, "CONECTANDO AO CATÁLOGO...");
    await runStartupTask("conectar às configurações", loadStoreSettings);
    window.setInterval(() => { runStartupTask("atualizar configurações", loadStoreSettings, 7000); }, 20000);

    updateWelcomeLoading(38, "CARREGANDO CATÁLOGO...");
    await runStartupTask("carregar o catálogo", loadProducts, 12000);

    updateWelcomeLoading(57, "PREPARANDO SEU CARRINHO...");
    await runStartupTask("recuperar pedido em andamento", () => restoreGuestOrderStatus({ force: true, reason: "startup" }), 9000);
    renderFavoritesPanel();

    updateWelcomeLoading(73, "CARREGANDO AVALIAÇÕES...");
    await runStartupTask("carregar avaliações", loadPublicReviews, 7000);

    updateWelcomeLoading(90, "CARREGANDO ANÚNCIOS...");
    await runStartupTask("carregar anúncios", loadGumboAds, 7000);

    window.setInterval(() => { runStartupTask("atualizar avaliações", loadPublicReviews, 7000); }, 30000);
    window.setInterval(() => { runStartupTask("atualizar anúncios", loadGumboAds, 7000); }, 30000);
    if (!window.__gumboAdsRealtimeBound) {
      window.__gumboAdsRealtimeBound = true;
      try {
        supabaseClient.channel("gumbo-store-ads-live")
          .on("postgres_changes", { event: "*", schema: "public", table: "store_ads" }, () => {
            window.setTimeout(() => { runStartupTask("atualizar anúncio", () => loadGumboAds({ forceFresh: true }), 7000); }, 350);
          })
          .subscribe();
      } catch (error) { console.warn("Atualização automática de anúncios indisponível:", error); }
    }
    updateWelcomeLoading(100, "CATÁLOGO PRONTO!");
    window.dispatchEvent(new Event("gumbo:store-ready"));
  } catch (error) {
    console.error("Erro crítico durante a inicialização da Gumbo Store:", error);
    window.dispatchEvent(new Event("gumbo:store-load-error"));
  }
}

initialize();

/* Gumbo Store — anúncios dinâmicos gerenciados pelo painel administrativo. */
async function loadGumboAds(options = {}) {
  const forceFresh = options.forceFresh === true;
  const video = document.querySelector("#gumbo-ad-video");
  const empty = document.querySelector("#gumbo-ad-empty");
  const screen = document.querySelector("#gumbo-ad-screen");
  if (!video || !empty || !screen) return;

  const showEmpty = (message) => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
    empty.hidden = false;
    const note = empty.querySelector("small");
    if (note && message) note.textContent = message;
  };

  try {
    // Lê os registros ativos e usa file_path como recuperação caso public_url
    // tenha sido salvo vazio por uma versão anterior do painel.
    let { data, error } = await supabaseClient
      .from("store_ads")
      .select("id,title,file_path,public_url,is_active,sort_order,created_at,updated_at")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });
    let cachedAds = [];
    try { cachedAds = JSON.parse(localStorage.getItem("gumbo-store-ads-cache-v1") || "[]"); } catch (_) {}
    if (error) {
      if (Array.isArray(cachedAds) && cachedAds.length) {
        console.warn("Usando o último anúncio salvo enquanto a conexão é restabelecida.");
        data = cachedAds;
        error = null;
      } else {
        throw error;
      }
    } else if ((!Array.isArray(data) || data.length === 0) && Array.isArray(cachedAds) && cachedAds.length) {
      // Algumas sessões recebem uma resposta vazia transitória do PostgREST após
      // atualizar. Preserve o último anúncio conhecido; mudanças administrativas
      // explícitas invalidam esse cache pelo evento Realtime.
      console.warn("Consulta retornou vazia; mantendo temporariamente o último anúncio carregado.");
      data = cachedAds;
    }

    const ads = (Array.isArray(data) ? data : []).map(ad => {
      let url = String(ad.resolved_url || ad.public_url || "").trim();
      if (!url && ad.file_path) {
        url = supabaseClient.storage.from("store-ads").getPublicUrl(ad.file_path).data?.publicUrl || "";
      }
      // A versão no URL força a atualização do arquivo depois de reativar/trocar anúncio.
      if (url && ad.updated_at && !url.includes("gumbo_v=")) url += `${url.includes("?") ? "&" : "?"}gumbo_v=${encodeURIComponent(ad.updated_at)}`;
      return { ...ad, resolved_url: url };
    }).filter(ad => ad.resolved_url);

    if (ads.length) {
      try { localStorage.setItem("gumbo-store-ads-cache-v1", JSON.stringify(ads)); } catch (_) {}
    } else if (forceFresh) {
      try { localStorage.removeItem("gumbo-store-ads-cache-v1"); } catch (_) {}
    }

    if (!ads.length) {
      showEmpty("Os próximos anúncios da Gumbo Store aparecerão aqui.");
      screen.classList.remove("has-ad-video");
      return;
    }

    let savedPlayback = null;
    try {
      savedPlayback = JSON.parse(localStorage.getItem("gumbo-ad-playback-state-v2") || "null");
      if (!savedPlayback) {
        // Migra a posição da V29, que era guardada apenas na sessão da aba.
        savedPlayback = JSON.parse(sessionStorage.getItem("gumbo-ad-playback-state-v1") || "null");
        if (savedPlayback) localStorage.setItem("gumbo-ad-playback-state-v2", JSON.stringify(savedPlayback));
      }
    } catch (_) {}
    const previousAdUrl = video.dataset.adUrl || video.currentSrc || video.src || savedPlayback?.url || "";
    const liveTime = Number(video.currentTime) || 0;
    const previousAdTime = liveTime > 0 ? liveTime : Math.max(0, Number(savedPlayback?.time) || 0);
    const savedElapsed = liveTime > 0 ? 0 : (savedPlayback?.url === previousAdUrl && savedPlayback?.savedAt
      ? Math.max(0, (Date.now() - Number(savedPlayback.savedAt)) / 1000) : 0);
    const previousAdIndex = ads.findIndex(ad => ad.resolved_url === previousAdUrl);
    video.dataset.adCount = String(ads.length);
    let current = previousAdIndex >= 0 ? previousAdIndex : 0;
    const playAd = (index, autoplay = false) => {
      current = (index + ads.length) % ads.length;
      const ad = ads[current];
      const nextUrl = ad.resolved_url;
      if (video.dataset.adUrl !== nextUrl) {
        video.dataset.adUrl = nextUrl;
        video.pause();
        video.src = nextUrl;
        video.load();
        if (index === previousAdIndex && previousAdTime > 0) {
          const restoreTime = () => {
            if (Number.isFinite(video.duration) && video.duration > 0) {
              const expected = previousAdTime + savedElapsed;
              const target = ads.length === 1
                ? expected % video.duration
                : Math.min(expected, Math.max(0, video.duration - 0.25));
              video.currentTime = Math.max(0, Math.min(target, Math.max(0, video.duration - 0.25)));
            }
            video.removeEventListener("loadedmetadata", restoreTime);
          };
          video.addEventListener("loadedmetadata", restoreTime);
        }
      }
      // O vídeo é uma peça publicitária passiva: sem controles do visitante.
      video.controls = false;
      video.removeAttribute("controls");
      video.setAttribute("controlslist", "nofullscreen nodownload noplaybackrate noremoteplayback");
      video.setAttribute("disablepictureinpicture", "");
      video.setAttribute("disableremoteplayback", "");
      video.setAttribute("webkit-playsinline", "");
      video.playsInline = true;
      // O anúncio não oferece controles ao visitante, mas o áudio permanece habilitado.
      // Alguns navegadores bloqueiam autoplay com som; nesse caso iniciamos silencioso
      // e liberamos o áudio na primeira interação normal do visitante com a página.
      video.autoplay = false;
      video.removeAttribute("autoplay");
      video.loop = ads.length === 1;
      video.preload = gumboStoreEntered ? "auto" : "none";
      video.controls = false;
      video.removeAttribute("controls");
      video.setAttribute("disablepictureinpicture", "");
      video.setAttribute("disableremoteplayback", "");
      video.setAttribute("controlslist", "nofullscreen nodownload noplaybackrate noremoteplayback");
      video.setAttribute("aria-label", ad.title || "Anúncio da Gumbo Store");
      empty.hidden = true;
      video.hidden = false;
      screen.classList.add("has-ad-video");
      if (autoplay && gumboStoreEntered) {
        const checkoutOpen = document.body.classList.contains("purchase-flow-lock") || document.body.classList.contains("overlay-lock");
        video.muted = checkoutOpen;
        video.defaultMuted = checkoutOpen;
        const startPlayback = video.play();
        if (startPlayback && typeof startPlayback.catch === "function") {
          startPlayback.catch(() => {
            video.muted = true;
            video.play().catch(() => {});
          });
        }
      }
    };

    const saveAdPlaybackPosition = () => {
      const url = video.dataset.adUrl || video.currentSrc || video.src || "";
      if (!url || !Number.isFinite(video.currentTime)) return;
      try {
        localStorage.setItem("gumbo-ad-playback-state-v2", JSON.stringify({
          url, time: Number(video.currentTime) || 0, savedAt: Date.now()
        }));
      } catch (_) {}
    };
    if (video.dataset.playbackPersistenceBound !== "true") {
      video.dataset.playbackPersistenceBound = "true";
      let lastSavedAt = 0;
      video.addEventListener("timeupdate", () => {
        if (Date.now() - lastSavedAt < 2500) return;
        lastSavedAt = Date.now();
        saveAdPlaybackPosition();
      });
      window.addEventListener("pagehide", saveAdPlaybackPosition);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") saveAdPlaybackPosition();
        else {
          const state = (() => { try { return JSON.parse(localStorage.getItem("gumbo-ad-playback-state-v2") || "null"); } catch (_) { return null; } })();
          const currentUrl = video.dataset.adUrl || video.currentSrc || video.src || "";
          if (state?.url === currentUrl && Number.isFinite(video.duration) && video.duration > 0) {
            const expected = Number(state.time || 0) + Math.max(0, (Date.now() - Number(state.savedAt || Date.now())) / 1000);
            if (expected > video.currentTime + 2) {
              video.currentTime = Number(video.dataset.adCount) === 1 ? expected % video.duration : Math.min(expected, video.duration - 0.25);
            }
          }
          if (gumboStoreEntered && !video.hidden && (video.currentSrc || video.src)) {
            const locked = document.body.classList.contains("purchase-flow-lock") || document.body.classList.contains("overlay-lock");
            video.muted = locked;
            video.defaultMuted = locked;
            video.play().catch(() => { video.muted = true; video.play().catch(() => {}); });
          }
        }
      });
    }

    video.onerror = () => {
      console.warn("Falha ao reproduzir o vídeo de anúncio:", video.currentSrc || video.src);
      showEmpty("Não foi possível reproduzir este vídeo. Confira o formato do arquivo no painel.");
    };
    video.onended = () => { if (ads.length > 1) playAd(current + 1, true); };

    // Desbloqueia o áudio sem exibir botões ou controles no player.
    // O gesto é do próprio visitante na página (toque/clique/tecla), não um controle do anúncio.
    if (video.dataset.audioUnlockBound !== "true") {
      video.dataset.audioUnlockBound = "true";
      const unlockAdAudio = () => {
        if (!gumboStoreEntered || document.body.classList.contains("purchase-flow-lock") || document.body.classList.contains("overlay-lock") || video.hidden || !video.currentSrc && !video.src) return;
        video.muted = false;
        video.defaultMuted = false;
        const resume = video.play();
        if (resume && typeof resume.catch === "function") resume.catch(() => {});
      };
      ["pointerdown", "touchstart", "keydown"].forEach(eventName => {
        document.addEventListener(eventName, unlockAdAudio, { passive: true });
      });
    }
    // Prepara o anúncio sem reproduzir som ou imagem antes da entrada.
    window.__gumboStartAdPlayback = () => {
      if (!video.hidden && (video.currentSrc || video.src)) playAd(current, true);
    };
    if (gumboStoreEntered) window.__gumboStartAdPlayback();
    else playAd(current, false);
  } catch (error) {
    console.warn("Não foi possível atualizar os anúncios da Gumbo Store:", error);
    // Uma falha temporária de rede não deve apagar um anúncio que já estava tocando.
    if (video.hidden || !(video.currentSrc || video.src)) {
      showEmpty("Não foi possível carregar os anúncios agora. Tentaremos novamente automaticamente.");
      screen.classList.remove("has-ad-video");
    }
  }
}


/* Mantém o banner público sem ações de expansão/ajuste, inclusive se algum
   componente legado inserir esses botões dinamicamente. */
(function lockPublicAdActions(){
  const banner = document.querySelector("#gumbo-ad-tv");
  if (!banner) return;
  const removeAdActions = () => {
    banner.querySelectorAll("button,[role='button'],a").forEach(element => {
      const signature = [
        element.className?.baseVal || element.className || "",
        element.id || "",
        element.getAttribute("aria-label") || "",
        element.getAttribute("title") || "",
        element.textContent || ""
      ].join(" ").toLowerCase();
      if (/(expand|fullscreen|full.?screen|fit|ajust|tela cheia|expandir)/.test(signature)) {
        element.remove();
      }
    });
  };
  removeAdActions();
  if (typeof MutationObserver !== "undefined") {
    const observer = new MutationObserver(removeAdActions);
    observer.observe(banner, { childList: true, subtree: true });
  }
})();




// PEDIDOS DE ESTOQUE — solicitação privada enviada diretamente ao painel ADM.
function ensureStockRequestModal() {
  let modal = $("#stock-request-modal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.className = "modal-shell hidden";
  modal.id = "stock-request-modal";
  modal.setAttribute("aria-hidden", "true");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.innerHTML = `
    <div class="modal-backdrop" id="stock-request-backdrop"></div>
    <div class="modal-card review-modal-card stock-request-modal-card">
      <div class="modal-header"><div><p class="eyebrow">GUMBO STORE 💙🐱</p><h2>Peça um item para nosso estoque</h2></div></div>
      <div class="checkout-content guest-review-content">
        <div class="guest-review-hero"><p class="eyebrow">SUA SUGESTÃO É PRIVADA</p><h3>O que você gostaria de encontrar por aqui?</h3><p>Conte qual item, set ou produto você gostaria que a Gumbo Store trouxesse. Sua sugestão será enviada diretamente para nossa equipe.</p></div>
        <form id="stock-request-form" class="guest-review-form">
          <label><span class="field-label-icon">@ Seu usuário do TikTok (obrigatório)</span><input id="stock-request-tiktok" type="text" maxlength="40" placeholder="@seuusuario" autocomplete="off" required></label>
          <label><span class="field-label-icon">💬 Sua sugestão ou comentário (obrigatório)</span><textarea id="stock-request-message" rows="5" maxlength="1000" placeholder="Conte qual item, set ou produto você gostaria que a Gumbo Store trouxesse..." required></textarea></label>
          <p class="checkout-message" id="stock-request-feedback" aria-live="polite"></p>
          <button type="submit" class="primary-button full" id="stock-request-submit">Enviar pedido de estoque 💙</button>
          <button type="button" class="secondary-button full" id="stock-request-close">Fechar</button>
        </form>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const close = () => closePanel(modal);
  $("#stock-request-close")?.addEventListener("click", close);
  $("#stock-request-backdrop")?.addEventListener("click", close);
  document.addEventListener("keydown", event => { if (event.key === "Escape" && modal.classList.contains("open")) close(); });
  $("#stock-request-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $("#stock-request-submit");
    const feedback = $("#stock-request-feedback");
    const username = String($("#stock-request-tiktok")?.value || "").trim().replace(/^@+/, "");
    const message = String($("#stock-request-message")?.value || "").trim();
    if (!username || !message) { setMessage(feedback, "Preencha seu @ do TikTok e sua sugestão.", "error"); return; }
    if (!/^[A-Za-z0-9._]{2,40}$/.test(username)) { setMessage(feedback, "Confira seu @ do TikTok. Use apenas letras, números, ponto ou underline.", "error"); return; }
    if (message.length < 3) { setMessage(feedback, "Escreva um pouco mais sobre sua sugestão.", "error"); return; }
    button.disabled = true; button.textContent = "Enviando...";
    const { error } = await supabaseClient.from("stock_requests").insert({ tiktok_username: username, requested_item: "Sugestão de estoque", message });
    if (error) {
      console.error("Erro ao enviar pedido de estoque:", error);
      setMessage(feedback, "Não foi possível enviar agora. Tente novamente em instantes.", "error");
      button.disabled = false; button.textContent = "Enviar pedido de estoque 💙";
      return;
    }
    form.reset();
    setMessage(feedback, "Pedido enviado! Obrigado pela sugestão. 💙", "success");
    toast("Pedido de estoque enviado! 💙");
    window.setTimeout(() => closePanel(modal), 1100);
  });
  return modal;
}

document.querySelector("#open-stock-request")?.addEventListener("click", () => {
  const modal = ensureStockRequestModal();
  const form = document.querySelector("#stock-request-form");
  form?.reset();
  const feedback = document.querySelector("#stock-request-feedback");
  if (feedback) setMessage(feedback, "", "");
  const button = document.querySelector("#stock-request-submit");
  if (button) { button.disabled = false; button.textContent = "Enviar pedido de estoque 💙"; }
  openPanel(modal);
});


// O botão público abre o painel completo de avaliação, com @ obrigatório.
document.querySelector("#open-public-review")?.addEventListener("click", () => {
  const modal = ensureGuestReviewModal();
  const form = $("#guest-review-form");
  if (form) { delete form.dataset.orderId; delete form.dataset.tiktokUsername; }
  const username = $("#guest-review-tiktok");
  const comment = $("#guest-review-text");
  if (username) username.value = "";
  if (comment) comment.value = "";
  const note = $("#guest-review-delivered-at");
  if (note) note.textContent = "Sua avaliação será analisada antes de aparecer publicamente.";
  const message = $("#guest-review-message");
  if (message) setMessage(message, "", "");
  const button = form?.querySelector('button[type="submit"]');
  if (button) { button.disabled = false; button.textContent = "Enviar avaliação 🤍"; }
  setGuestReviewRating(0);
  openPanel(modal);
});
