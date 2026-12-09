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
  discount_event_mm2: ""
};
let currentEventFilter = "";
let currentCategory = "Todas";
let currentGame = "ftf";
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
      discount_event_mm2: publicSettings?.discount_event_mm2 || ""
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
  let result = [...products].filter(p => String(p.game || "ftf").toLowerCase() === currentGame);
  if (currentCategory !== "Todas") {
    result = result.filter(p => String(p.category || "").toLowerCase() === currentCategory.toLowerCase());
  }
  if (currentGame === "ftf" && currentEventFilter) result = result.filter(p => String(p.event_name || "") === currentEventFilter);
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

function renderCatalog() {
  const filtered = getFilteredProducts();
  if ($("#catalog-count")) $("#catalog-count").textContent = `${filtered.length} ${filtered.length === 1 ? "item" : "itens"}`;
  catalogDisplayProducts = filtered.map(product => ({
    ...product,
    price: getProductPrice(product),
    original_price: Number(product.price) || 0,
    discount_percent: getDiscountPercent(product)
  }));
  catalogVisibleLimit = Math.min(10, catalogDisplayProducts.length);
  renderProducts(catalogDisplayProducts.slice(0, catalogVisibleLimit));
  const grid = $("#product-grid");
  // Carrega mais 10 marretas quando o cliente rola dentro do painel do catálogo.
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
    container.innerHTML = `<div class="empty-panel"><strong>Nenhum favorito ainda.</strong><p>Toque no coração de uma marreta para adicioná-la aos favoritos.</p></div>`;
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

function copyOrderText() {
  const cart = loadCart();
  if (!cart.length) return toast("O carrinho está vazio.");
  navigator.clipboard?.writeText(orderText(cart)).then(() => toast("Pedido copiado.")).catch(() => toast("Não foi possível copiar."));
}

function clearShoppingCart() {
  clearCart();
  renderCart([]);
  syncCartUI();
  toast("Carrinho limpo.");
}

function renderCheckout() {
  const content = $("#checkout-section .checkout-content");
  if (content) content.innerHTML = `
    <div class="checkout-loading-state" id="checkout-loading-state" role="status" aria-live="polite">
      <div class="checkout-loading-icon">💙</div>
      <p class="eyebrow">GUMBO STORE</p>
      <h3>Preparando seu pedido...</h3>
      <p>Estamos conferindo o estoque e calculando o total.</p>
    </div>`;
}

async function openCheckout() {
  const cart = loadCart();
  if (!cart.length) return toast("Adicione pelo menos um produto ao carrinho.");
  if (cart.some(item => (item.game || "ftf") !== (cart[0].game || "ftf"))) return toast("Separe os produtos por jogo: não é possível finalizar FTF e MM2 no mesmo pedido.", "error");
  if (!storeSettings.online) return toast("O atendimento está offline no momento.");
  guestOrderSessionToken += 1;
  stopGuestOrderStatusPolling();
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
  await createGuestOrder();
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
  if (!storeSettings.online) {
    closePanel($("#checkout-section"));
    return toast("O atendimento está offline no momento.", "error");
  }
  const cart = loadCart();
  if (!cart.length) {
    closePanel($("#checkout-section"));
    return toast("Seu carrinho está vazio.", "error");
  }
  const items = cart.map(item => ({ product_id: item.id, quantity: Math.max(1, Math.floor(Number(item.qty) || 1)) }));
  const content = $("#checkout-section .checkout-content");
  if (content) content.innerHTML = `<div class="checkout-loading-state" role="status" aria-live="polite"><div class="checkout-loading-icon">💙</div><p class="eyebrow">GUMBO STORE</p><h3>Criando seu pedido...</h3><p>Conferindo disponibilidade e total dos produtos.</p></div>`;

  // A sobrecarga pública de um argumento cria pedidos sem exigir TikTok, Roblox ou nome Pix no site.
  const { data, error } = await supabaseClient.rpc("create_guest_order", { p_items: items });
  if (error) {
    console.error("create_guest_order:", error);
    if (content) content.innerHTML = `<div class="checkout-error-state"><h3>Não foi possível criar o pedido</h3><p>${escapeHtml(error.message || "Confira a conexão e tente novamente.")}</p><button type="button" class="secondary-button full" id="checkout-try-again">Tentar novamente</button><button type="button" class="secondary-button full" id="checkout-return-cart">Voltar ao carrinho</button></div>`;
    $("#checkout-try-again")?.addEventListener("click", createGuestOrder);
    $("#checkout-return-cart")?.addEventListener("click", () => { closePanel($("#checkout-section")); openCart(); });
    return;
  }

  const payload = typeof data === "string" ? { order_id: data } : (data || {});
  const orderId = payload.order_id || payload.id;
  const accessToken = String(payload.guest_access_token || "");
  let total = Number(payload.total);
  if (orderId && (!Number.isFinite(total) || !accessToken)) {
    try {
      const statusArgs = accessToken ? { p_order_id: orderId, p_access_token: accessToken } : { p_order_id: orderId };
      const statusResult = await supabaseClient.rpc("get_guest_order_status", statusArgs);
      if (!statusResult.error && statusResult.data?.found) {
        if (!Number.isFinite(total)) total = Number(statusResult.data.total);
      }
    } catch (statusError) { console.warn("Não foi possível completar os dados do pedido:", statusError); }
  }
  if (!orderId || !Number.isFinite(total) || !accessToken) {
    console.error("Resposta inesperada de create_guest_order:", data);
    if (content) content.innerHTML = `<div class="checkout-error-state"><h3>Não foi possível preparar o pedido</h3><p>O Supabase precisa retornar o código, o total e o token privado do pedido para proteger seu acesso e registrar o aviso de Pix. Seu carrinho foi preservado. Confira a função create_guest_order(jsonb) no Supabase antes de tentar novamente.</p><button type="button" class="secondary-button full" id="checkout-return-cart">Voltar ao carrinho</button></div>`;
    $("#checkout-return-cart")?.addEventListener("click", () => { closePanel($("#checkout-section")); openCart(); });
    return;
  }

  setPendingGuestOrderId(orderId, accessToken);
  try {
    sessionStorage.setItem("gumbo-order-chat-summary", JSON.stringify({
      orderId: String(orderId),
      items: cart.map(item => ({ name: String(item.name || "Produto"), qty: Math.max(1, Math.floor(Number(item.qty) || 1)) })),
      total
    }));
  } catch (e) { console.warn("Não foi possível guardar o resumo do pedido:", e); }
  try {
    const mm2Item = cart.find(item => item.game === "mm2");
    sessionStorage.setItem("gumbo-order-delivery-meta", JSON.stringify({ orderId: String(orderId), game: mm2Item ? "mm2" : "ftf" }));
  } catch (_) {}

  clearCart();
  syncCartUI();
  renderCart([]);
  stopQueuePreviewPolling();
  guestOrderCancelInProgress = false;
  renderGuestPixPanel(orderId, total, cart);
  toast(`Pedido #${String(orderId).slice(0, 8).toUpperCase()} criado. Faça o Pix e envie os dados pelo TikTok.`);
}

function getSavedOrderChatSummary(orderId) {
  try {
    const saved = JSON.parse(sessionStorage.getItem("gumbo-order-chat-summary") || "null");
    if (!saved || String(saved.orderId) !== String(orderId)) return null;
    return saved;
  } catch (_) { return null; }
}

function renderGuestPixPanel(orderId, total, cart = []) {
  const content = $("#checkout-section .checkout-content");
  if (!content) return;
  const orderShort = String(orderId).slice(0, 8).toUpperCase();
  const copyItems = cart.map(item => `• ${String(item.name || "Produto").trim()}${Number(item.qty) > 1 ? ` ×${Math.floor(Number(item.qty))}` : ""}`).join("\n");
  const orderMessage = `𝗚𝗨𝗠𝗕𝗢 𝗦𝗧𝗢𝗥𝗘 💙🐱\n\n𝙋𝙚𝙙𝙞𝙙𝙤 : ${orderShort}\n🫧 Itens escolhidos:\n${copyItems}\n\n💰 Valor total:\n${money(total)}`;
  content.innerHTML = `
    <div class="checkout-success-card guest-status-panel gumbo-chat-pix-panel" data-order-id="${escapeHtml(orderId)}">
      <p class="eyebrow">PAGAMENTO VIA PIX</p>
      <h2>Finalize seu pedido 💙</h2>
      <p class="gumbo-order-code">Pedido <strong>#${escapeHtml(orderShort)}</strong></p>
      <div class="checkout-total gumbo-pix-total"><span>Total do pedido</span><strong>${money(total)}</strong></div>
      <div class="pix-visual pix-gumbo-frame gumbo-pix-visual" aria-label="QR Code Pix">
        <div class="pix-qr-shell"><img src="pix-qr.png" alt="QR Code para pagamento via Pix" class="pix-qr" width="360" height="360"></div>
      </div>
      <div class="pix-key-box"><span class="pix-key-label">Chave Pix</span><div class="pix-key-row"><strong class="pix-key-value">${escapeHtml(storeSettings.pix_key || "Pix indisponível")}</strong><button type="button" class="secondary-button" id="copy-pix-key-success">Copiar chave</button></div></div>
      <details class="checkout-collapsible checkout-important-info" open>
        <summary>⚠️ Comprovante obrigatório</summary>
        <p>Após pagar, envie o comprovante pelo <strong>chat do TikTok oficial da GUMBO STORE</strong>, junto com a lista do pedido copiada aqui no site.</p>
      </details>
      <details class="checkout-collapsible">
        <summary>ⓘ Política de reembolso</summary>
        <p>Confira os itens e o valor antes de pagar. Em caso de erro da loja ou falha que impeça a entrega, fale com a GUMBO STORE pelo chat do TikTok para análise e solução, respeitando os direitos previstos na legislação aplicável.</p>
      </details>
      <p class="gumbo-chat-instruction">Depois do Pix, toque em <strong>Já fiz o Pix</strong> e em <strong>Copiar lista do pedido</strong>. Em seguida, esta janela será fechada para você enviar os dois pelo TikTok.</p>
      <a class="secondary-button full gumbo-tiktok-link" href="https://www.tiktok.com/@gumbostoreofc" target="_blank" rel="noopener noreferrer">Abrir TikTok oficial ↗</a>
      <div class="gumbo-order-actions">
        <button type="button" class="primary-button full" id="guest-payment-done">Já fiz o Pix</button>
        <button type="button" class="secondary-button full" id="copy-order-chat-list">Copiar lista do pedido</button>
      </div>
      <p class="checkout-message" id="guest-order-message" aria-live="polite"></p>
      <p class="gumbo-chat-footnote">O aviso de pagamento não confirma o recebimento do Pix. A conferência é manual pela loja.</p>
    </div>`;
  resetPanelScroll($("#checkout-section"));
  $("#copy-pix-key-success")?.addEventListener("click", copyPixKey);
  let paymentNoticeDone = false;
  let orderListCopied = false;
  const finishIfReady = () => {
    if (!paymentNoticeDone || !orderListCopied) return;
    dismissGuestOrderFlow(orderId);
    closePanel($("#checkout-section"));
    toast("Pronto! Envie a lista copiada e o comprovante pelo chat do TikTok.");
  };
  $("#guest-payment-done")?.addEventListener("click", async () => {
    const button = $("#guest-payment-done");
    const message = $("#guest-order-message");
    if (paymentNoticeDone) return;
    button.disabled = true;
    button.textContent = "Registrando aviso...";
    const accessToken = getPendingGuestOrderAccessToken(orderId);
    const args = accessToken ? { p_order_id: orderId, p_access_token: accessToken } : { p_order_id: orderId };
    const { data, error } = await supabaseClient.rpc("request_guest_payment_verification", args);
    if (error || data?.success === false) {
      console.error("request_guest_payment_verification:", error);
      button.disabled = false;
      button.textContent = "Já fiz o Pix";
      return setMessage(message, data?.message || error?.message || "Não foi possível registrar o aviso. Tente novamente.", "error");
    }
    paymentNoticeDone = true;
    button.textContent = "Aviso registrado ✓";
    button.classList.add("is-complete");
    setMessage(message, "Aviso registrado. A loja ainda fará a conferência manual do Pix.", "success");
    finishIfReady();
  });
  $("#copy-order-chat-list")?.addEventListener("click", async () => {
    const button = $("#copy-order-chat-list");
    try {
      await navigator.clipboard.writeText(orderMessage);
      orderListCopied = true;
      button.textContent = "Lista copiada ✓";
      button.classList.add("is-complete");
      finishIfReady();
    } catch (error) {
      console.error("Não foi possível copiar a lista:", error);
      setMessage($("#guest-order-message"), "Não foi possível copiar automaticamente. Permita o acesso à área de transferência e tente novamente.", "error");
    }
  });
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

function renderGuestPaymentRejectedPanel(orderId, reason = "O pagamento ainda não foi localizado.", total = 0) {
  const content = $("#checkout-section .checkout-content");
  if (!content) return;
  const orderShort = String(orderId).slice(0, 8).toUpperCase();
  const saved = getSavedOrderChatSummary(orderId);
  const lines = (saved?.items || []).map(item => `• ${String(item.name || "Produto")}${Number(item.qty) > 1 ? ` ×${Number(item.qty)}` : ""}`).join("\n");
  const messageText = `𝗚𝗨𝗠𝗕𝗢 𝗦𝗧𝗢𝗥𝗘 💙🐱\n\n𝙋𝙚𝙙𝙞𝙙𝙤 : ${orderShort}\n🫧 Itens escolhidos:\n${lines || "• Consulte os itens do pedido"}\n\n💰 Valor total:\n${money(total)}`;
  content.innerHTML = `
    <div class="checkout-success-card guest-status-panel gumbo-chat-pix-panel" data-order-id="${escapeHtml(orderId)}">
      <p class="eyebrow">PAGAMENTO EM ANÁLISE</p>
      <h2>Precisamos falar com você</h2>
      <p>${escapeHtml(reason)}</p>
      <p>Envie o comprovante e a lista do pedido pelo chat do TikTok oficial da GUMBO STORE para conferirmos.</p>
      <button type="button" class="primary-button full" id="copy-rejected-order-list">Copiar lista do pedido</button>
      <a class="secondary-button full" href="https://www.tiktok.com/@gumbostoreofc" target="_blank" rel="noopener noreferrer">Abrir TikTok da GUMBO STORE ↗</a>
      <p class="gumbo-chat-footnote">Pedido #${escapeHtml(orderShort)} · Total ${money(total)}. Não faça outro Pix antes de falar com a loja.</p>
    </div>`;
  $("#copy-rejected-order-list")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(messageText); toast("Lista do pedido copiada. Envie-a pelo TikTok."); }
    catch (_) { toast("Não foi possível copiar a lista.", "error"); }
  });
}

async function renderGuestDeliveryPanel(order) {
  setPendingGuestOrderId(order.id, getPendingGuestOrderAccessToken(order.id));
  const content = $("#checkout-section .checkout-content");
  if (!content) return;
  const orderShort = String(order.id).slice(0, 8).toUpperCase();
  content.innerHTML = `
    <div class="checkout-success-card guest-status-panel gumbo-chat-pix-panel" data-order-id="${escapeHtml(order.id)}">
      <p class="eyebrow">PAGAMENTO CONFERIDO</p>
      <h2>Obrigado pela compra! 💙</h2>
      <p>A loja conferiu seu pagamento. As próximas instruções e a entrega serão combinadas diretamente pelo chat do TikTok.</p>
      <p class="gumbo-order-code">Pedido <strong>#${escapeHtml(orderShort)}</strong></p>
      <a class="primary-button full" href="https://www.tiktok.com/@gumbostoreofc" target="_blank" rel="noopener noreferrer">Abrir TikTok oficial ↗</a>
      <p class="gumbo-chat-footnote">Se ainda não enviou a lista e o comprovante, envie-os pelo chat para a equipe localizar seu pedido.</p>
      <button type="button" class="secondary-button full" id="guest-finish">Fechar</button>
    </div>`;
  resetPanelScroll($("#checkout-section"));
  $("#guest-finish")?.addEventListener("click", () => {
    dismissGuestOrderFlow(order.id);
    closePanel($("#checkout-section"));
  });
}

function renderGuestDeliveredPanel(order, autoOpen = false) {
  setPendingGuestOrderId(order.id);
  const modal = ensureGuestReviewModal();
  const when = $("#guest-review-delivered-at");
  if (when) when.textContent = `Entrega concluída em ${order.delivered_at ? formatDate(order.delivered_at) : "data registrada"}`;
  const reviewAvatar = $("#guest-review-random-avatar");
  if (reviewAvatar) reviewAvatar.src = REVIEW_AVATARS[Math.floor(Math.random() * REVIEW_AVATARS.length)];
  const username = order.tiktok_username ? `@${String(order.tiktok_username).replace(/^@/, "")}` : "@cliente";
  const author = $("#guest-review-author-box");
  if (author) author.innerHTML = `<strong>Seu TikTok:</strong> ${escapeHtml(username)}<br><small>A avaliação será publicada com este @.</small>`;
  const form = $("#guest-review-form");
  if (form) {
    form.dataset.orderId = String(order.id);
    form.dataset.tiktokUsername = order.tiktok_username || "";
    const ratingInput = $("#guest-review-rating");
    const textInput = $("#guest-review-text");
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
  const orderId = form.dataset.orderId || "";
  const tiktokUsername = form.dataset.tiktokUsername || "";
  const rating = Number($("#guest-review-rating")?.value || 0);
  const textValue = normalizeText($("#guest-review-text")?.value);
  const message = $("#guest-review-message");

  if (!orderId || !tiktokUsername) return setMessage(message, "Não encontramos os dados deste pedido.", "error");
  if (!rating || rating < 1 || rating > 5) return setMessage(message, "Toque nas estrelinhas para escolher uma nota de 1 a 5.", "error");
  if (textValue.length < 3) return setMessage(message, "Escreva um comentário com pelo menos 3 caracteres.", "error");

  const button = form.querySelector('button[type="submit"]');
  if (button) { button.disabled = true; button.textContent = "Enviando..."; }

  const reviewArgs = {
    p_order_id: orderId,
    p_tiktok_username: tiktokUsername,
    p_rating: rating,
    p_text: textValue
  };
  const accessToken = getPendingGuestOrderAccessToken(orderId);
  if (accessToken) reviewArgs.p_access_token = accessToken;
  const { data, error } = await supabaseClient.rpc("submit_guest_review", reviewArgs);

  if (error || !data?.success) {
    console.error("submit_guest_review:", error || data);
    if (button) { button.disabled = false; button.textContent = "Enviar avaliação"; }
    return setMessage(message, error?.message || data?.message || "Não foi possível enviar a avaliação.", "error");
  }

  dismissGuestOrderFlow(orderId);
  localStorage.setItem(`thoune-review-submitted:${orderId}`, "1");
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
  $("#copy-order-button")?.addEventListener("click", copyOrderText);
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
    const nextGame = button.dataset.game === "mm2" ? "mm2" : "ftf";
    if (nextGame === currentGame) return;
    currentGame = nextGame;
    currentCategory = "Todas";
    currentEventFilter = "";
    $$("[data-game]").forEach(tab => { const active = tab === button; tab.classList.toggle("is-active", active); tab.setAttribute("aria-pressed", active ? "true" : "false"); });
    $$(".category").forEach(b => b.classList.toggle("active", b.dataset.category === "Todas"));
    $$(".event-filter-option").forEach(b => b.classList.toggle("active", !b.dataset.eventFilter));
    const eventDivider = $(".event-sort-divider"); if (eventDivider) eventDivider.hidden = currentGame === "mm2";
    $$(".event-filter-option").forEach(b => b.hidden = currentGame === "mm2" && Boolean(b.dataset.eventFilter));
    const rarityNames = currentGame === "mm2" ? ["Todas","Chroma","Unique","Ancient","Godly","Vintage","Legendary","Rare","Uncommon","Common"] : ["Todas","Lendária","Épica","Rara","Comum","Exclusiva","Atualização"];
    const categoryRow = $("#category-row");
    if (categoryRow) categoryRow.innerHTML = rarityNames.map((name,index) => `<button type="button" class="category ${index===0?"active":""}" data-category="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join("");
    $$(".category").forEach(category => category.addEventListener("click", () => { currentCategory=category.dataset.category||"Todas"; $$(".category").forEach(b=>b.classList.toggle("active",b===category)); renderCatalog(); }));
    const isMm2 = currentGame === "mm2";
    const search = $("#search-input"); if (search) search.placeholder = isMm2 ? "Buscar faca, arma ou raridade..." : "Buscar marreta...";
    const catalogTitle = $("#catalog-title"); if (catalogTitle) catalogTitle.textContent = isMm2 ? "Facas e armas disponíveis" : "Marretas disponíveis";
    const catalogSubtitle = $("#catalog-subtitle"); if (catalogSubtitle) catalogSubtitle.textContent = isMm2 ? "Encontre seus itens favoritos de Murder Mystery 2." : "Encontre sua próxima marreta sem complicação.";
    const emptyTitle = $("#catalog-empty-title"); if (emptyTitle) emptyTitle.textContent = "Nenhum item encontrado";
    const loadingText = $("#catalog-loading-text"); if (loadingText) loadingText.textContent = isMm2 ? "Carregando itens de Murder Mystery 2..." : "Carregando marretas...";
    const welcomeSubtitle = $("#welcome-subtitle"); if (welcomeSubtitle) welcomeSubtitle.textContent = isMm2 ? "Facas e armas para Murder Mystery 2." : "Encontre a marreta que combina com você.";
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

  document.addEventListener("click", async event => {
    const add = event.target.closest("[data-product-add]");
    if (add) {
      const product = products.find(p => String(p.id) === String(add.dataset.productAdd));
      if (!product) return;
      const availableStock = Math.max(0, Math.floor((Number(product.stock) || 0) - (Number(product.stock_reserved) || 0)));
      if (product.out_of_stock || availableStock <= 0) {
        toast("Este produto está sem estoque no momento.", "error");
        return;
      }
      const cart=loadCart();
      const productGame = String(product.game || "ftf").toLowerCase() === "mm2" ? "mm2" : "ftf";
      if (cart.length && cart.some(item => (item.game || "ftf") !== productGame)) {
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
      syncCartUI(); toast(productGame === "mm2" ? "Item MM2 adicionado ao carrinho." : "Marreta adicionada ao carrinho.");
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

    updateWelcomeLoading(16, "CONECTANDO À LOJA...");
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
