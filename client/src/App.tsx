import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, bytesToBase64 } from "@hatch/space-sdk/client";
import {
  BatteryCharging,
  Cable,
  Camera,
  Check,
  ChevronLeft,
  ClipboardList,
  Copy,
  Flame,
  Headphones,
  Home,
  ImageOff,
  LayoutGrid,
  Lock,
  LockOpen,
  MessageCircle,
  Minus,
  Package,
  Pencil,
  PlugZap,
  Plus,
  QrCode,
  Search,
  Settings,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Star,
  Store,
  Trash2,
  Truck,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type Store = ApiResponse<typeof api, "getStore">;
type Product = Store["products"][number];
type Order = Store["orders"][number];
type OrderResult = ApiResponse<typeof api, "createOrder">;

const PAYMENT_LABEL: Record<Order["paymentMethod"], string> = {
  pix: "Pix",
  cartao_debito: "Débito",
  cartao_credito: "Crédito",
  dinheiro: "Dinheiro",
  combinar: "Combinar",
};

const STATUS_LABEL: Record<Order["status"], string> = {
  novo: "Novo",
  confirmado: "Confirmado",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

const PAYMENT_STATUS_LABEL: Record<Order["paymentStatus"], string> = {
  aguardando: "Aguardando pagamento",
  pago: "Pago e conferido",
  recusado: "Pagamento não caiu",
};

const STATUS_COLOR: Record<Order["status"], string> = {
  novo: "var(--accent)",
  confirmado: "var(--amber)",
  entregue: "var(--whats)",
  cancelado: "var(--danger)",
};

function brl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

// "12,50" / "12.50" / "1.234,56" -> 1250 / 1250 / 123456
function parseMoney(text: string): number | null {
  const clean = text.replace(/[^\d.,]/g, "").trim();
  if (!clean) return null;
  let normalized: string;
  if (clean.includes(",")) {
    normalized = clean.replace(/\./g, "").replace(",", ".");
  } else {
    normalized = clean;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

function moneyInput(cents: number | null): string {
  if (cents == null) return "";
  return (cents / 100).toFixed(2).replace(".", ",");
}

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

// Converte a foto escolhida para um JPEG leve. Se o aparelho não conseguir
// decodificar para converter, manda o arquivo original quando ele já é um
// formato que a loja mostra — a foto nunca some em silêncio.
async function fileToPhoto(
  file: File,
): Promise<{ dataBase64: string; mimeType: string }> {
  try {
    const bitmap =
      typeof createImageBitmap === "function"
        ? await createImageBitmap(file).catch(() => null)
        : null;
    let width = 0;
    let height = 0;
    let draw: (context: CanvasRenderingContext2D, w: number, h: number) => void;
    if (bitmap) {
      width = bitmap.width;
      height = bitmap.height;
      draw = (context, w, h) => context.drawImage(bitmap, 0, 0, w, h);
    } else {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("decode"));
          el.src = url;
        });
        width = img.naturalWidth;
        height = img.naturalHeight;
        draw = (context, w, h) => context.drawImage(img, 0, 0, w, h);
        return canvasToJpeg(width, height, draw);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    try {
      return canvasToJpeg(width, height, draw);
    } finally {
      bitmap.close();
    }
  } catch {
    if (PHOTO_TYPES.includes(file.type) && file.size <= 5_500_000) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return { dataBase64: bytesToBase64(bytes), mimeType: file.type };
    }
    throw new Error(
      "Não consegui ler essa foto neste aparelho. Tente uma foto JPG ou PNG da galeria.",
    );
  }
}

function canvasToJpeg(
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D, w: number, h: number) => void,
): { dataBase64: string; mimeType: string } {
  if (!width || !height) throw new Error("decode");
  const max = 1200;
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("decode");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  draw(context, canvas.width, canvas.height);
  const dataBase64 = canvas.toDataURL("image/jpeg", 0.85).split(",")[1] ?? "";
  if (!dataBase64) throw new Error("decode");
  return { dataBase64, mimeType: "image/jpeg" };
}

// Foto do produto com reserva: se o endereço da foto falhar, mostra o
// espaço "sem imagem" em vez de um ícone quebrado.
function ProductPhoto({
  src,
  alt,
  iconSize,
  className = "h-full w-full object-cover",
}: {
  src: string | null;
  alt: string;
  iconSize: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[linear-gradient(135deg,#e8eef9,#dbeafe)] text-[var(--accent)]">
        <ImageOff size={iconSize} aria-hidden />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

const CART_KEY = "sistema-de-vendas-cart";
const ADMIN_TOKEN_KEY = "sistema-de-vendas-admin-token";

// Sessão destravada do painel ADM (código guardado só nesta aba do aparelho).
const AdminSession = createContext<{
  token: string | null;
  setToken: (token: string | null) => void;
}>({ token: null, setToken: () => {} });

function loadCart(): Record<number, number> {
  try {
    const raw = localStorage.getItem(CART_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const cart: Record<number, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const id = Number(key);
      if (Number.isInteger(id) && typeof value === "number" && value > 0) {
        cart[id] = Math.min(999, Math.floor(value));
      }
    }
    return cart;
  } catch {
    return {};
  }
}

export function App() {
  const queryClient = useQueryClient();
  const [adminToken, setAdminTokenState] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(ADMIN_TOKEN_KEY);
    } catch {
      return null;
    }
  });
  function setAdminToken(token: string | null) {
    setAdminTokenState(token);
    try {
      if (token) sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
      else sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      // sem storage: a sessão fica só enquanto a página está aberta
    }
  }
  const store = useQuery({
    queryKey: ["store", adminToken],
    queryFn: () => api.getStore({ adminToken }),
  });
  const [view, setView] = useState<"loja" | "gerenciar">("loja");
  const [cart, setCart] = useState<Record<number, number>>(loadCart);
  const [cartOpen, setCartOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch {
      // storage indisponível: carrinho fica só na sessão
    }
  }, [cart]);

  const data = store.data;
  const productsById = useMemo(() => {
    const map = new Map<number, Product>();
    for (const product of data?.products ?? []) map.set(product.id, product);
    return map;
  }, [data]);

  // Effective cart: only products still for sale, qty capped by stock.
  const cartLines = useMemo(() => {
    const lines: { product: Product; qty: number }[] = [];
    for (const [idText, qty] of Object.entries(cart)) {
      const product = productsById.get(Number(idText));
      if (!product || !product.active) continue;
      const capped = product.stock != null ? Math.min(qty, product.stock) : qty;
      if (capped > 0) lines.push({ product, qty: capped });
    }
    return lines;
  }, [cart, productsById]);

  const cartCount = cartLines.reduce((sum, line) => sum + line.qty, 0);
  const cartTotal = cartLines.reduce(
    (sum, line) => sum + line.qty * line.product.priceCents,
    0,
  );

  function setQty(productId: number, qty: number) {
    setCart((prev) => {
      const next = { ...prev };
      if (qty <= 0) delete next[productId];
      else next[productId] = Math.min(999, qty);
      return next;
    });
  }

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["store"] });

  if (store.isPending) {
    return (
      <Shell>
        <main className="mx-auto w-full max-w-6xl px-4">
          <div className="flex flex-col items-center py-20 text-center">
            <span className="anim-float flex h-16 w-16 items-center justify-center rounded-3xl bg-[linear-gradient(135deg,var(--accent),#00c2ff)] text-white shadow-lg shadow-blue-500/30">
              <Zap size={32} />
            </span>
            <p className="mt-5 font-semibold text-[var(--dim)]">Carregando a loja…</p>
          </div>
        </main>
      </Shell>
    );
  }
  if (store.error || !data) {
    return (
      <Shell>
        <main className="mx-auto w-full max-w-6xl px-4">
          <div className="py-16 text-center">
            <p className="text-[var(--dim)]">Não consegui carregar a loja.</p>
            <button
              type="button"
              onClick={() => store.refetch()}
              className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2 font-semibold text-[var(--on-accent)]"
            >
              Tentar de novo
            </button>
          </div>
        </main>
      </Shell>
    );
  }

  const { settings, isOwner } = data;
  const newOrders = data.orders.filter((o) => o.status === "novo").length;
  const whatsappDigits = settings.whatsapp.replace(/\D/g, "");
  const storeWhats =
    whatsappDigits.length >= 10
      ? `https://wa.me/${whatsappDigits.length <= 11 ? `55${whatsappDigits}` : whatsappDigits}`
      : null;

  function scrollToId(id: string) {
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function goOffers() {
    setView("loja");
    window.setTimeout(() => {
      if (document.getElementById("ofertas")) scrollToId("ofertas");
      else scrollToId("produtos");
    }, 60);
  }

  const tickerItems = [
    "Pague no Pix",
    "Débito e crédito",
    "Retire na loja",
    "Entrega combinada",
    "Capinhas, carregadores e fones",
  ];

  return (
    <Shell>
      <header
        className="anim-glow sticky top-0 z-30 text-white shadow-lg shadow-blue-950/25"
        style={{
          backgroundImage:
            "linear-gradient(120deg, #060c1a 0%, #062a6e 38%, #0066ff 62%, #060c1a 100%)",
        }}
      >
        <div className="overflow-hidden bg-[linear-gradient(90deg,#ff4d24,#ff8a00)] py-1 text-[11px] font-extrabold uppercase tracking-widest text-white">
          <div className="marquee-track">
            {[0, 1].map((copy) => (
              <div
                key={copy}
                aria-hidden={copy === 1}
                className="flex shrink-0 items-center gap-8 pr-8"
              >
                {tickerItems.map((item) => (
                  <span key={item} className="flex items-center gap-8">
                    {item}
                    <Zap size={11} aria-hidden />
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div className="mx-auto w-full max-w-6xl px-3 pb-4 pt-3 sm:px-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="anim-float flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#00c2ff,#0066ff)] shadow-lg shadow-cyan-400/40">
                <Zap size={24} aria-hidden />
              </span>
              <div className="min-w-0">
                <h1 className="font-display text-[21px] font-bold leading-none tracking-wide min-[420px]:text-[26px] sm:text-[28px]">
                  {settings.storeName}
                </h1>
                <p className="mt-0.5 truncate text-[13px] text-blue-100/85">
                  {settings.tagline || "Acessórios pro seu celular"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setView(view === "loja" ? "gerenciar" : "loja")}
                  className="relative flex items-center gap-1.5 rounded-full border border-white/35 bg-white/10 px-3.5 py-2 text-sm font-semibold backdrop-blur transition hover:bg-white/20 active:scale-95"
                  aria-label={view === "loja" ? "Gerenciar a loja" : "Ver a loja"}
                >
                  {view === "loja" ? <Settings size={17} /> : <Store size={17} />}
                  <span className="hidden sm:inline">
                    {view === "loja" ? "Gerenciar" : "Ver loja"}
                  </span>
                  {view === "loja" && newOrders > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-xs font-bold text-white">
                      {newOrders}
                    </span>
                  )}
                </button>
              )}
              {view === "loja" && (
                <button
                  type="button"
                  onClick={() => setCartOpen(true)}
                  className="relative flex items-center gap-1.5 rounded-full bg-[linear-gradient(135deg,#ff4d24,#ff8a00)] px-3.5 py-2 text-sm font-bold text-white shadow-lg shadow-orange-600/40 transition hover:brightness-110 active:scale-95"
                  aria-label={`Abrir carrinho, ${cartCount} itens`}
                >
                  <ShoppingCart size={17} />
                  <span className="money">
                    {cartCount > 0 ? brl(cartTotal) : "Carrinho"}
                  </span>
                  {cartCount > 0 && (
                    <span
                      key={cartCount}
                      className="anim-pop absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-xs font-extrabold text-[#ff4d24]"
                    >
                      {cartCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>

          {view === "loja" && (
            <>
              <form
                className="mt-3 flex items-center rounded-full bg-white p-1 shadow-md"
                onSubmit={(event) => {
                  event.preventDefault();
                  scrollToId("produtos");
                }}
              >
                <input
                  aria-label="Buscar produto"
                  placeholder="Buscar capinha, carregador, fone…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  className="min-w-0 flex-1 bg-transparent px-4 text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Limpar busca"
                    onClick={() => setSearch("")}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)]"
                  >
                    <X size={17} />
                  </button>
                )}
                <button
                  type="submit"
                  aria-label="Buscar"
                  className="flex shrink-0 items-center gap-1.5 rounded-full bg-[linear-gradient(135deg,#ff4d24,#ff8a00)] px-4 py-2 font-bold text-white transition hover:brightness-110 active:scale-95"
                >
                  <Search size={17} />
                  <span className="hidden sm:inline">Buscar</span>
                </button>
              </form>
              <div className="no-scrollbar mt-2 flex items-center gap-2 overflow-x-auto text-xs">
                <span className="flex shrink-0 items-center gap-1 font-bold text-orange-300">
                  <Flame size={13} aria-hidden /> Em alta:
                </span>
                {["capinha", "carregador", "fone", "película"].map(
                  (term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => {
                        setSearch(term);
                        window.setTimeout(() => scrollToId("produtos"), 60);
                      }}
                      className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 font-medium text-blue-50 transition hover:bg-white/30 active:scale-95"
                    >
                      {term}
                    </button>
                  ),
                )}
              </div>
            </>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-3 pb-32 sm:px-4">
        {notice && (
          <p
            role="status"
            className="anim-rise mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm font-medium shadow-sm"
          >
            {notice}
          </p>
        )}

        {view === "loja" ? (
          <Storefront
            products={data.products.filter((p) => p.active)}
            isOwner={isOwner}
            cart={cart}
            search={search}
            onSearchChange={setSearch}
            onSetQty={setQty}
            onManage={() => setView("gerenciar")}
            onOpenCart={() => setCartOpen(true)}
          />
        ) : (
          <AdminSession.Provider
            value={{ token: adminToken, setToken: setAdminToken }}
          >
            <Manage data={data} invalidate={invalidate} notify={setNotice} />
          </AdminSession.Provider>
        )}
      </main>

      <nav
        aria-label="Navegação da loja"
        className="bottom-safe-offset-3 fixed left-1/2 z-40 flex -translate-x-1/2 items-stretch gap-1 rounded-full bg-[#060c1a]/90 p-1.5 shadow-2xl shadow-blue-950/40 backdrop-blur"
      >
        <NavItem
          icon={<Home size={20} />}
          label="Início"
          active={view === "loja"}
          onClick={() => {
            setView("loja");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
        <NavItem
          icon={<Flame size={20} />}
          label="Ofertas"
          active={false}
          onClick={goOffers}
        />
        <NavItem
          icon={<ShoppingCart size={20} />}
          label="Carrinho"
          active={cartOpen}
          badge={cartCount}
          onClick={() => setCartOpen(true)}
        />
        {isOwner ? (
          <NavItem
            icon={view === "loja" ? <Settings size={20} /> : <Store size={20} />}
            label={view === "loja" ? "Gerenciar" : "Loja"}
            active={view === "gerenciar"}
            badge={view === "loja" ? newOrders : 0}
            onClick={() => setView(view === "loja" ? "gerenciar" : "loja")}
          />
        ) : storeWhats ? (
          <a
            href={storeWhats}
            target="_blank"
            rel="noreferrer"
            aria-label="Falar com a loja no WhatsApp"
            className="flex min-w-[68px] flex-col items-center justify-center gap-0.5 rounded-full px-3 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:text-white active:scale-95"
          >
            <MessageCircle size={20} />
            WhatsApp
          </a>
        ) : null}
      </nav>

      {cartOpen && (
        <CartSheet
          lines={cartLines}
          totalCents={cartTotal}
          settings={settings}
          onSetQty={setQty}
          onClose={() => setCartOpen(false)}
          onOrdered={() => {
            setCart({});
            invalidate();
          }}
        />
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="#060c1a" />
      {children}
    </div>
  );
}

function NavItem({
  icon,
  label,
  active,
  badge = 0,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={`relative flex min-w-[68px] flex-col items-center justify-center gap-0.5 rounded-full px-3 py-1.5 text-[11px] font-semibold transition active:scale-95 ${
        active
          ? "bg-[linear-gradient(135deg,#0066ff,#00c2ff)] text-white shadow-lg shadow-blue-600/40"
          : "text-slate-300 hover:text-white"
      }`}
    >
      {icon}
      {label}
      {badge > 0 && (
        <span
          key={badge}
          className="anim-pop absolute right-2 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--promo)] px-1 text-[11px] font-extrabold text-white"
        >
          {badge}
        </span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------- storefront

function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const SHORTCUTS: {
  label: string;
  term: string;
  icon: LucideIcon;
  gradient: string;
}[] = [
  { label: "Tudo", term: "", icon: LayoutGrid, gradient: "linear-gradient(135deg,#0b1220,#334155)" },
  { label: "Capinhas", term: "capinha", icon: Smartphone, gradient: "linear-gradient(135deg,#0066ff,#00c2ff)" },
  { label: "Carregadores", term: "carregador", icon: PlugZap, gradient: "linear-gradient(135deg,#ff4d24,#ff8a00)" },
  { label: "Fones", term: "fone", icon: Headphones, gradient: "linear-gradient(135deg,#7c3aed,#ec4899)" },
  { label: "Películas", term: "pelicula", icon: Shield, gradient: "linear-gradient(135deg,#0891b2,#22d3ee)" },
  { label: "Cabos", term: "cabo", icon: Cable, gradient: "linear-gradient(135deg,#059669,#34d399)" },
  { label: "Baterias", term: "bateria", icon: BatteryCharging, gradient: "linear-gradient(135deg,#d97706,#facc15)" },
];

function BannerCarousel({
  onSeeProducts,
  onSeeOffers,
}: {
  onSeeProducts: () => void;
  onSeeOffers: () => void;
}) {
  const slides: {
    title: string;
    sub: string;
    cta: string;
    icon: LucideIcon;
    gradient: string;
    action: () => void;
  }[] = [
    {
      title: "Acessórios pro seu celular",
      sub: "Capinha, carregador, fone e mais, direto da bancada pra você.",
      cta: "Ver produtos",
      icon: Headphones,
      gradient: "linear-gradient(120deg,#062a6e,#0066ff 55%,#00c2ff)",
      action: onSeeProducts,
    },
    {
      title: "Achadinhos com preço bom",
      sub: "Confira as ofertas e os destaques que separamos na loja.",
      cta: "Ver ofertas",
      icon: Flame,
      gradient: "linear-gradient(120deg,#7f1d1d,#ff4d24 55%,#ff8a00)",
      action: onSeeOffers,
    },
    {
      title: "Pague do seu jeito",
      sub: "Pix, débito, crédito ou dinheiro. Retire na loja ou peça entrega.",
      cta: "Começar a comprar",
      icon: QrCode,
      gradient: "linear-gradient(120deg,#064e3b,#059669 55%,#34d399)",
      action: onSeeProducts,
    },
  ];
  const [slide, setSlide] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(
      () => setSlide((current) => (current + 1) % slides.length),
      4500,
    );
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slide]);

  const current = slides[slide] ?? slides[0];
  if (!current) return null;
  const Icon = current.icon;

  return (
    <section
      aria-label="Destaques da loja"
      className="relative mt-4 overflow-hidden rounded-3xl text-white shadow-lg shadow-blue-900/20"
      style={{ backgroundImage: current.gradient }}
    >
      <div
        aria-hidden
        className="absolute -right-10 -top-16 h-56 w-56 rounded-full bg-white/10"
      />
      <div
        aria-hidden
        className="absolute -bottom-24 left-1/3 h-48 w-48 rounded-full bg-white/10"
      />
      <div
        key={slide}
        className="anim-slide relative flex min-h-[172px] items-center justify-between gap-4 p-5 sm:min-h-[208px] sm:p-8"
      >
        <div className="max-w-md">
          <h2 className="font-display text-4xl font-bold leading-[0.95] sm:text-5xl">
            {current.title}
          </h2>
          <p className="mt-2 text-sm text-white/90 sm:text-base">{current.sub}</p>
          <button
            type="button"
            onClick={current.action}
            className="mt-4 rounded-full bg-white px-5 py-2.5 font-extrabold text-slate-900 shadow-md transition hover:scale-[1.03] active:scale-95"
          >
            {current.cta}
          </button>
        </div>
        <span className="anim-float hidden h-28 w-28 shrink-0 items-center justify-center rounded-[2rem] bg-white/15 shadow-inner backdrop-blur sm:flex sm:h-36 sm:w-36">
          <Icon size={72} aria-hidden />
        </span>
        <span className="anim-float flex h-20 w-20 shrink-0 items-center justify-center rounded-3xl bg-white/15 backdrop-blur sm:hidden">
          <Icon size={44} aria-hidden />
        </span>
      </div>
      <div className="absolute bottom-3 right-5 flex gap-1.5">
        {slides.map((item, index) => (
          <button
            key={item.title}
            type="button"
            aria-label={`Banner ${index + 1}: ${item.title}`}
            aria-current={index === slide}
            onClick={() => setSlide(index)}
            className={`min-h-0 rounded-full transition-all duration-300 ${
              index === slide ? "h-2 w-7 bg-white" : "h-2 w-2 bg-white/50"
            }`}
          />
        ))}
      </div>
    </section>
  );
}

function Storefront({
  products,
  isOwner,
  cart,
  search,
  onSearchChange,
  onSetQty,
  onManage,
  onOpenCart,
}: {
  products: Product[];
  isOwner: boolean;
  cart: Record<number, number>;
  search: string;
  onSearchChange: (value: string) => void;
  onSetQty: (productId: number, qty: number) => void;
  onManage: () => void;
  onOpenCart: () => void;
}) {
  const [category, setCategory] = useState<string>("");
  const [toast, setToast] = useState<{ name: string; key: number } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const product of products) {
      if (product.category) set.add(product.category);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [products]);

  const visible = products.filter((product) => {
    if (category && product.category !== category) return false;
    if (search) {
      const haystack = normalizeText(
        `${product.name} ${product.description} ${product.category}`,
      );
      if (!haystack.includes(normalizeText(search))) return false;
    }
    return true;
  });

  const discounted = products.filter(
    (p) => p.compareAtCents != null && p.compareAtCents > p.priceCents,
  );
  const featured = products.filter((p) => p.featured);
  const deals = (discounted.length > 0 ? discounted : featured.length > 0 ? featured : products).slice(0, 10);
  const browsing = Boolean(search || category);

  function wrapSetQty(productId: number, qty: number) {
    if (qty > (cart[productId] ?? 0)) {
      const product = products.find((p) => p.id === productId);
      if (product) setToast({ name: product.name, key: Date.now() });
    }
    onSetQty(productId, qty);
  }

  function scrollToId(id: string) {
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <section className="pb-4">
      <BannerCarousel
        onSeeProducts={() => scrollToId("produtos")}
        onSeeOffers={() => {
          if (document.getElementById("ofertas")) scrollToId("ofertas");
          else scrollToId("produtos");
        }}
      />

      {products.length === 0 ? (
        <div className="anim-rise mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-5 py-12 text-center shadow-sm">
          <span className="anim-float mx-auto flex h-20 w-20 items-center justify-center rounded-[1.75rem] bg-[linear-gradient(135deg,#0066ff,#00c2ff)] text-white shadow-lg shadow-blue-500/30">
            <ShoppingBag size={38} aria-hidden />
          </span>
          <h2 className="font-display mt-5 text-3xl font-bold">
            {isOwner ? "Sua loja está pronta para vender" : "Loja em montagem"}
          </h2>
          <p className="mx-auto mt-2 max-w-sm text-[var(--dim)]">
            {isOwner
              ? "Cadastre o primeiro produto com foto e preço — capinha, carregador, fone, o que você vende — e ele aparece aqui na vitrine para os clientes pedirem."
              : "Os produtos estão chegando. Volte daqui a pouco!"}
          </p>
          {isOwner && (
            <button
              type="button"
              onClick={onManage}
              className="mt-6 rounded-full bg-[linear-gradient(135deg,#ff4d24,#ff8a00)] px-6 py-3 font-extrabold text-white shadow-lg shadow-orange-500/30 transition hover:brightness-110 active:scale-95"
            >
              Cadastrar primeiro produto
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="anim-rise mt-3 grid grid-cols-4 gap-1 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-sm sm:grid-cols-7">
            {SHORTCUTS.map((shortcut) => {
              const Icon = shortcut.icon;
              const active = normalizeText(search) === shortcut.term;
              return (
                <button
                  key={shortcut.label}
                  type="button"
                  aria-pressed={active}
                  aria-label={`Ver ${shortcut.label.toLowerCase()}`}
                  onClick={() => {
                    onSearchChange(shortcut.term);
                    setCategory("");
                    window.setTimeout(() => scrollToId("produtos"), 60);
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-2xl px-1 py-2 transition hover:bg-[var(--surface-2)] active:scale-95"
                >
                  <span
                    className={`flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-md transition ${
                      active ? "ring-2 ring-[var(--accent)] ring-offset-2" : ""
                    }`}
                    style={{ backgroundImage: shortcut.gradient }}
                  >
                    <Icon size={23} aria-hidden />
                  </span>
                  <span className="text-xs font-semibold leading-tight">
                    {shortcut.label}
                  </span>
                </button>
              );
            })}
          </div>

          {!browsing && deals.length > 0 && (
            <div
              id="ofertas"
              className="mt-4 scroll-mt-56 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[linear-gradient(135deg,#ff4d24,#ff8a00)] text-white shadow-md shadow-orange-500/30">
                    <Flame size={20} aria-hidden />
                  </span>
                  <span className="font-display text-[26px] font-bold leading-none text-[var(--promo)]">
                    {discounted.length > 0 ? "Ofertas" : "Destaques da loja"}
                  </span>
                </h2>
                <span className="text-sm font-medium text-[var(--dim)]">
                  {deals.length} {deals.length === 1 ? "item" : "itens"}
                </span>
              </div>
              <div className="no-scrollbar -mx-1 mt-3 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1">
                {deals.map((product, index) => (
                  <div
                    key={product.id}
                    className="flex w-[152px] shrink-0 snap-start sm:w-[184px]"
                  >
                    <ProductCard
                      product={product}
                      qtyInCart={cart[product.id] ?? 0}
                      onSetQty={wrapSetQty}
                      index={index}
                      labelSuffix=" nas ofertas"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {categories.length > 0 && (
            <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto pb-1">
              <CategoryChip
                label="Tudo"
                selected={category === ""}
                onClick={() => setCategory("")}
              />
              {categories.map((name) => (
                <CategoryChip
                  key={name}
                  label={name}
                  selected={category === name}
                  onClick={() => setCategory(name)}
                />
              ))}
            </div>
          )}

          <div id="produtos" className="mt-5 scroll-mt-56">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-display text-[28px] font-bold leading-none">
                {search
                  ? `Resultados para “${search}”`
                  : category || "Pra você"}
              </h2>
              <span className="shrink-0 text-sm text-[var(--dim)]">
                {visible.length}{" "}
                {visible.length === 1 ? "produto" : "produtos"}
              </span>
            </div>

            {visible.length === 0 ? (
              <div className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-5 py-12 text-center shadow-sm">
                <Search size={40} className="mx-auto text-[var(--dim)]" aria-hidden />
                <p className="mt-3 font-semibold">
                  Nenhum produto encontrado com essa busca.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onSearchChange("");
                    setCategory("");
                  }}
                  className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-white transition hover:brightness-110 active:scale-95"
                >
                  Ver todos os produtos
                </button>
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5">
                {visible.map((product, index) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    qtyInCart={cart[product.id] ?? 0}
                    onSetQty={wrapSetQty}
                    index={index}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {toast && (
        <div
          key={toast.key}
          role="status"
          className="anim-toast fixed bottom-24 left-1/2 z-40 flex max-w-[94vw] items-center gap-3 rounded-full bg-[var(--navy)] py-2 pl-4 pr-2 text-white shadow-2xl"
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--whats)]">
            <Check size={15} aria-hidden />
          </span>
          <span className="truncate text-sm font-medium">
            {toast.name} adicionado
          </span>
          <button
            type="button"
            onClick={() => {
              setToast(null);
              onOpenCart();
            }}
            className="shrink-0 rounded-full bg-[linear-gradient(135deg,#ff4d24,#ff8a00)] px-3.5 py-1.5 text-sm font-extrabold transition hover:brightness-110 active:scale-95"
          >
            Abrir
          </button>
        </div>
      )}
    </section>
  );
}

function CategoryChip({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={
        selected
          ? "shrink-0 whitespace-nowrap rounded-full bg-[linear-gradient(135deg,#0066ff,#00a3ff)] px-4 py-2 text-sm font-bold text-white shadow-md shadow-blue-500/25 transition active:scale-95"
          : "shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--dim)] shadow-sm transition hover:text-[var(--text)] active:scale-95"
      }
    >
      {label}
    </button>
  );
}

function ProductCard({
  product,
  qtyInCart,
  onSetQty,
  index = 0,
  labelSuffix = "",
}: {
  product: Product;
  qtyInCart: number;
  onSetQty: (productId: number, qty: number) => void;
  index?: number;
  labelSuffix?: string;
}) {
  const soldOut = product.stock != null && product.stock <= 0;
  const lowStock =
    product.stock != null && product.stock > 0 && product.stock <= 10;
  const discount =
    product.compareAtCents != null && product.compareAtCents > product.priceCents
      ? Math.round((1 - product.priceCents / product.compareAtCents) * 100)
      : 0;
  const priceText = brl(product.priceCents).replace("R$", "").trim();

  return (
    <article
      className="anim-rise group flex w-full flex-col overflow-hidden rounded-2xl bg-[var(--surface)] shadow-sm ring-1 ring-black/5 transition duration-300 hover:-translate-y-1 hover:shadow-xl"
      style={{ animationDelay: `${Math.min(index, 11) * 60}ms` }}
    >
      <div className="relative aspect-square overflow-hidden bg-[var(--surface-2)]">
        <ProductPhoto
          src={product.imageUrl}
          alt={product.name}
          iconSize={36}
          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
        />
        {product.featured && (
          <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-[linear-gradient(135deg,#0066ff,#00a3ff)] px-2 py-0.5 text-xs font-bold text-white shadow">
            <Star size={12} aria-hidden /> Destaque
          </span>
        )}
        {discount > 0 && (
          <span className="absolute right-0 top-0 rounded-bl-2xl bg-[var(--promo)] px-2 py-1 text-xs font-extrabold text-white shadow">
            -{discount}%
          </span>
        )}
        {soldOut && (
          <span className="absolute inset-x-0 bottom-0 bg-black/70 py-1 text-center text-sm font-bold text-white">
            Esgotado
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col p-2.5 sm:p-3">
        <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug">
          {product.name}
        </h3>
        <div className="mt-1 flex items-center gap-1.5">
          <span className="rounded border border-teal-600/50 px-1 text-[11px] font-extrabold leading-tight text-teal-700">
            Pix
          </span>
          {product.category && (
            <span className="truncate text-xs text-[var(--dim)]">
              {product.category}
            </span>
          )}
        </div>
        {product.description && (
          <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-[var(--dim)]">
            {product.description}
          </p>
        )}
        <div className="mt-auto pt-2">
          {product.compareAtCents != null && discount > 0 && (
            <p className="money text-[13px] leading-tight text-[var(--dim)] line-through">
              {brl(product.compareAtCents)}
            </p>
          )}
          <p className="money flex items-baseline gap-1 leading-none text-[var(--promo)]">
            <span className="text-sm font-extrabold">R$</span>
            <span className="font-display text-[28px] font-bold">{priceText}</span>
          </p>
          {lowStock && product.stock != null && (
            <div className="mt-1.5">
              <div className="h-1.5 overflow-hidden rounded-full bg-orange-100">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,#ff4d24,#ff8a00)] transition-all duration-500"
                  style={{ width: `${Math.max(14, product.stock * 10)}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] font-extrabold text-[var(--promo)]">
                {product.stock <= 3
                  ? `Restam só ${product.stock}!`
                  : `Restam ${product.stock}`}
              </p>
            </div>
          )}
          <div className="mt-2.5">
            {soldOut ? (
              <button
                type="button"
                disabled
                className="w-full rounded-xl bg-[var(--surface-2)] py-2.5 font-semibold text-[var(--dim)]"
              >
                Esgotado
              </button>
            ) : qtyInCart === 0 ? (
              <button
                type="button"
                onClick={() => onSetQty(product.id, 1)}
                aria-label={`Adicionar ${product.name} ao carrinho${labelSuffix}`}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[linear-gradient(135deg,#0066ff,#00a3ff)] py-2.5 font-bold text-white shadow-md shadow-blue-500/25 transition hover:brightness-110 active:scale-95"
              >
                <ShoppingCart size={16} aria-hidden /> Adicionar
              </button>
            ) : (
              <QtyStepper
                qty={qtyInCart}
                max={product.stock ?? undefined}
                label={product.name}
                onChange={(qty) => onSetQty(product.id, qty)}
              />
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

function QtyStepper({
  qty,
  max,
  label,
  onChange,
}: {
  qty: number;
  max?: number;
  label: string;
  onChange: (qty: number) => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border-2 border-blue-100 bg-blue-50/70 px-1 py-1">
      <button
        type="button"
        aria-label={`Diminuir quantidade de ${label}`}
        onClick={() => onChange(qty - 1)}
        className="flex h-9 w-9 items-center justify-center rounded-lg bg-white shadow-sm transition active:scale-90"
      >
        <Minus size={17} />
      </button>
      <span className="money font-bold" aria-label={`Quantidade de ${label}: ${qty}`}>
        {qty}
      </span>
      <button
        type="button"
        aria-label={`Aumentar quantidade de ${label}`}
        onClick={() => onChange(qty + 1)}
        disabled={max != null && qty >= max}
        className="flex h-9 w-9 items-center justify-center rounded-lg bg-[linear-gradient(135deg,#0066ff,#00a3ff)] text-white shadow transition active:scale-90 disabled:opacity-40"
      >
        <Plus size={17} />
      </button>
    </div>
  );
}

// --------------------------------------------------------------------- sheet

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-[#060c1a]/60 backdrop-blur-sm sm:items-center">
      <div
        role="dialog"
        aria-label={title}
        className="anim-sheet max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-2xl sm:rounded-3xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-2xl font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)]"
          >
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-[var(--dim)]">
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-[var(--dim)]">{hint}</span>}
    </label>
  );
}

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[#f6f8fc] px-3.5 py-3 outline-none transition placeholder:text-[var(--dim)] focus:border-[var(--accent)] focus:bg-white focus:ring-2 focus:ring-blue-100";

// ---------------------------------------------------------------------- cart

function CartSheet({
  lines,
  totalCents,
  settings,
  onSetQty,
  onClose,
  onOrdered,
}: {
  lines: { product: Product; qty: number }[];
  totalCents: number;
  settings: Store["settings"];
  onSetQty: (productId: number, qty: number) => void;
  onClose: () => void;
  onOrdered: () => void;
}) {
  const [step, setStep] = useState<"cart" | "checkout" | "done">("cart");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [fulfillment, setFulfillment] = useState<"retirada" | "entrega">("retirada");
  const [address, setAddress] = useState("");
  const [payment, setPayment] = useState<Order["paymentMethod"]>("pix");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<OrderResult | null>(null);
  const [copied, setCopied] = useState(false);

  const createOrder = useMutation({
    mutationFn: () =>
      api.createOrder({
        customerName: name.trim(),
        customerPhone: phone.trim(),
        fulfillment,
        address: address.trim(),
        paymentMethod: payment,
        notes: notes.trim(),
        items: lines.map((line) => ({ productId: line.product.id, qty: line.qty })),
      }),
    onSuccess: (data) => {
      setResult(data);
      setStep("done");
      onOrdered();
    },
    onError: (err) =>
      setError(err instanceof Error ? err.message : "Não consegui enviar o pedido."),
  });

  function submit() {
    if (!name.trim()) {
      setError("Informe seu nome para fechar o pedido.");
      return;
    }
    const phoneDigits = phone.replace(/\D/g, "");
    if (phoneDigits.length < 10 || phoneDigits.length > 13) {
      setError("Informe seu WhatsApp com DDD para a loja confirmar o pedido.");
      return;
    }
    if (fulfillment === "entrega" && !address.trim()) {
      setError("Informe o endereço de entrega.");
      return;
    }
    setError("");
    createOrder.mutate();
  }

  const whatsappLink = useMemo(() => {
    if (!result || !settings.whatsapp) return null;
    const itemsText = result.items
      .map(
        (item) =>
          `• ${item.qty}x ${item.description} — ${brl(item.qty * item.unitPriceCents)}`,
      )
      .join("\n");
    const message = [
      `Olá, ${settings.storeName}! Fiz o pedido #${result.orderId} pela loja:`,
      itemsText,
      `Total: ${brl(result.totalCents)}`,
      `Nome: ${name.trim()}`,
      fulfillment === "entrega"
        ? `Entrega: ${address.trim()}`
        : "Retirada na loja",
      `Pagamento: ${PAYMENT_LABEL[payment]}`,
      notes.trim() ? `Obs.: ${notes.trim()}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const digits = settings.whatsapp.replace(/\D/g, "");
    const withCountry = digits.length <= 11 ? `55${digits}` : digits;
    return `https://wa.me/${withCountry}?text=${encodeURIComponent(message)}`;
  }, [result, settings, name, fulfillment, address, payment, notes]);

  if (step === "done" && result) {
    return (
      <Sheet title="Pedido feito!" onClose={onClose}>
        <div className="text-center">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--whats)] text-[var(--on-whats)]">
            <Check size={32} />
          </span>
          <p className="mt-4">
            Pedido <strong>#{result.orderId}</strong> registrado — total{" "}
            <strong className="money">{brl(result.totalCents)}</strong>.
          </p>
          <ul className="mx-auto mt-4 max-w-xs space-y-1 text-left text-sm text-[var(--dim)]">
            {result.items.map((item, index) => (
              <li key={index} className="flex justify-between gap-3">
                <span>
                  {item.qty}x {item.description}
                </span>
                <span className="money">{brl(item.qty * item.unitPriceCents)}</span>
              </li>
            ))}
          </ul>

          {whatsappLink ? (
            <>
              <p className="mt-5 text-sm text-[var(--dim)]">
                Para confirmar rapidinho, envie o pedido no WhatsApp da loja:
              </p>
              <a
                href={whatsappLink}
                target="_blank"
                rel="noreferrer"
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-[var(--whats)] py-3.5 font-bold text-[var(--on-whats)]"
              >
                <MessageCircle size={19} /> Enviar no WhatsApp
              </a>
            </>
          ) : (
            <p className="mt-5 text-sm text-[var(--dim)]">
              A loja já recebeu seu pedido e vai confirmar com você.
            </p>
          )}

          {payment === "pix" && settings.pixKey && (
            <div className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left">
              <p className="text-sm font-semibold">Chave Pix da loja</p>
              <p className="mt-1 break-all text-sm text-[var(--dim)]">{settings.pixKey}</p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(settings.pixKey)
                    .then(() => setCopied(true))
                    .catch(() => setCopied(false));
                }}
                className="mt-3 flex items-center gap-2 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold"
              >
                <Copy size={15} /> {copied ? "Copiado!" : "Copiar chave Pix"}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="mt-6 w-full rounded-full border border-[var(--border)] py-3 font-semibold"
          >
            Voltar para a loja
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={step === "cart" ? "Seu carrinho" : "Fechar pedido"} onClose={onClose}>
      {lines.length === 0 ? (
        <p className="py-8 text-center text-[var(--dim)]">
          Seu carrinho está vazio. Escolha um produto na vitrine!
        </p>
      ) : (
        <>
          <ul className="space-y-3">
            {lines.map(({ product, qty }) => (
              <li
                key={product.id}
                className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3"
              >
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[var(--surface-2)]">
                  <ProductPhoto src={product.imageUrl} alt={product.name} iconSize={20} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{product.name}</p>
                  <p className="money text-sm text-[var(--dim)]">
                    {brl(product.priceCents)} cada
                  </p>
                  <p className="money font-bold text-[var(--accent-strong)]">
                    {brl(product.priceCents * qty)}
                  </p>
                </div>
                <div className="w-28 shrink-0">
                  <QtyStepper
                    qty={qty}
                    max={product.stock ?? undefined}
                    label={product.name}
                    onChange={(next) => onSetQty(product.id, next)}
                  />
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-4 flex items-baseline justify-between border-t border-[var(--border)] pt-4">
            <span className="text-[var(--dim)]">Total</span>
            <span className="money font-display text-3xl font-bold">{brl(totalCents)}</span>
          </div>

          {step === "cart" ? (
            <button
              type="button"
              onClick={() => setStep("checkout")}
              className="mt-5 w-full rounded-full bg-[linear-gradient(135deg,#ff4d24,#ff8a00)] py-3.5 text-lg font-extrabold text-white shadow-lg shadow-orange-500/30 transition hover:brightness-110 active:scale-[0.98]"
            >
              Fechar pedido
            </button>
          ) : (
            <div className="mt-5 space-y-4">
              <Field label="Seu nome">
                <input
                  {...FIELDS.createOrder.customerName} aria-label="Seu nome"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Como a loja te chama?"
                  className={inputClass}
                  autoComplete="name"
                />
              </Field>
              <Field label="Seu WhatsApp (com DDD)">
                <input
                  {...FIELDS.createOrder.customerPhone} aria-label="Seu WhatsApp com DDD"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="(21) 99999-9999"
                  className={inputClass}
                  inputMode="tel"
                  autoComplete="tel"
                />
              </Field>

              <div>
                <span className="mb-1.5 block text-sm font-semibold text-[var(--dim)]">
                  Como você recebe?
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <ChoiceButton
                    label="Retirar na loja"
                    icon={<Store size={17} />}
                    selected={fulfillment === "retirada"}
                    onClick={() => setFulfillment("retirada")}
                  />
                  <ChoiceButton
                    label="Entrega"
                    icon={<Truck size={17} />}
                    selected={fulfillment === "entrega"}
                    onClick={() => setFulfillment("entrega")}
                  />
                </div>
              </div>

              {fulfillment === "entrega" && (
                <Field label="Endereço de entrega">
                  <input
                    {...FIELDS.createOrder.address} aria-label="Endereço de entrega"
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                    placeholder="Rua, número, bairro"
                    className={inputClass}
                    autoComplete="street-address"
                  />
                </Field>
              )}

              <div>
                <span className="mb-1.5 block text-sm font-semibold text-[var(--dim)]">
                  Pagamento
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(Object.keys(PAYMENT_LABEL) as Order["paymentMethod"][]).map(
                    (method) => (
                      <ChoiceButton
                        key={method}
                        label={PAYMENT_LABEL[method]}
                        selected={payment === method}
                        onClick={() => setPayment(method)}
                      />
                    ),
                  )}
                </div>
              </div>

              <Field label="Observação (opcional)">
                <input
                  {...FIELDS.createOrder.notes} aria-label="Observação do pedido"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Ex.: capinha preta, por favor"
                  className={inputClass}
                />
              </Field>

              {error && (
                <p role="alert" className="text-sm font-semibold text-[var(--danger)]">
                  {error}
                </p>
              )}

              <button
                type="button"
                onClick={submit}
                disabled={createOrder.isPending}
                className="w-full rounded-full bg-[var(--whats)] py-3.5 text-lg font-bold text-[var(--on-whats)] disabled:opacity-60"
              >
                {createOrder.isPending
                  ? "Enviando…"
                  : `Enviar pedido · ${brl(totalCents)}`}
              </button>
              <button
                type="button"
                onClick={() => setStep("cart")}
                className="flex w-full items-center justify-center gap-1 py-2 font-semibold text-[var(--dim)]"
              >
                <ChevronLeft size={17} /> Voltar ao carrinho
              </button>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

function ChoiceButton({
  label,
  icon,
  selected,
  onClick,
}: {
  label: string;
  icon?: ReactNode;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={
        selected
          ? "flex items-center justify-center gap-1.5 rounded-xl bg-[linear-gradient(135deg,#0066ff,#00a3ff)] px-2 py-3 text-sm font-bold text-white shadow-md shadow-blue-500/25 transition active:scale-95"
          : "flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-white px-2 py-3 text-sm font-semibold text-[var(--dim)] transition active:scale-95"
      }
    >
      {icon}
      {label}
    </button>
  );
}

// -------------------------------------------------------------------- manage

// Login do painel ADM: só o dono da loja chega aqui, e ainda precisa da
// senha do ADM. Na primeira vez ele cria a senha; depois, entra com ela.
function AdminLock({
  pinSet,
  invalidate,
  notify,
}: {
  pinSet: boolean;
  invalidate: () => void;
  notify: (message: string) => void;
}) {
  const { setToken } = useContext(AdminSession);
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");

  const enter = useMutation({
    mutationFn: async () =>
      pinSet
        ? await api.unlockAdmin({ pin })
        : await api.setAdminPin({ pin, currentPin: null, adminToken: null }),
    onSuccess: (result) => {
      setToken(result.adminToken);
      notify(pinSet ? "Painel ADM destravado." : "Senha do ADM criada. Painel destravado!");
      invalidate();
    },
    onError: (err) =>
      setError(err instanceof Error ? err.message : "Não consegui entrar."),
  });

  function submit() {
    if (pin.length < 6) {
      setError("A senha do ADM precisa de pelo menos 6 caracteres.");
      return;
    }
    if (!pinSet && pin !== confirm) {
      setError("As duas senhas não batem. Digite a mesma senha nos dois campos.");
      return;
    }
    setError("");
    enter.mutate();
  }

  return (
    <section className="mx-auto mt-8 w-full max-w-md rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm">
      <div className="flex flex-col items-center text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[linear-gradient(135deg,var(--accent),#00c2ff)] text-white shadow-lg shadow-blue-500/30">
          <Lock size={30} aria-hidden />
        </span>
        <h2 className="font-display mt-4 text-2xl font-bold">Painel ADM</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {pinSet
            ? "Área só do dono da loja. Digite a senha do ADM para gerenciar produtos, pedidos e pagamentos."
            : "Área só do dono da loja. Crie a senha do ADM para proteger produtos, pedidos e pagamentos. Guarde bem: sem ela o painel não abre."}
        </p>
      </div>
      <div className="mt-5 space-y-3">
        <Field label={pinSet ? "Senha do ADM" : "Crie a senha do ADM"}>
          <input
            {...FIELDS.setAdminPin.pin}
            aria-label={pinSet ? "Senha do ADM" : "Crie a senha do ADM"}
            type="password"
            autoComplete={pinSet ? "current-password" : "new-password"}
            value={pin}
            onChange={(event) => setPin(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
            }}
            placeholder="Pelo menos 6 caracteres"
            className={inputClass}
          />
        </Field>
        {!pinSet && (
          <Field label="Repita a senha">
            <input
              aria-label="Repita a senha do ADM"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submit();
              }}
              placeholder="A mesma senha de novo"
              className={inputClass}
            />
          </Field>
        )}
        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--danger)]">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={submit}
          disabled={enter.isPending}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-lg font-bold text-[var(--on-accent)] disabled:opacity-60"
        >
          <LockOpen size={19} aria-hidden />
          {enter.isPending
            ? "Entrando…"
            : pinSet
              ? "Entrar no painel ADM"
              : "Criar senha e entrar"}
        </button>
        <p className="text-center text-xs text-[var(--dim)]">
          Cliente nenhum vê esta área: quem abre a loja só vê a vitrine e faz
          pedido. A senha fica guardada embaralhada, nunca em texto puro.
        </p>
      </div>
    </section>
  );
}

function Manage({
  data,
  invalidate,
  notify,
}: {
  data: Store;
  invalidate: () => void;
  notify: (message: string) => void;
}) {
  const [tab, setTab] = useState<"pedidos" | "produtos" | "loja">(
    data.orders.some((o) => o.status === "novo") ? "pedidos" : "produtos",
  );
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [prefillName, setPrefillName] = useState("");
  const { token: adminToken, setToken: setAdminToken } =
    useContext(AdminSession);
  const lock = useMutation({
    mutationFn: () => api.lockAdmin({ adminToken }),
    onSuccess: () => {
      setAdminToken(null);
      notify("Painel ADM travado.");
      invalidate();
    },
    onError: () => {
      setAdminToken(null);
      invalidate();
    },
  });

  if (!data.adminUnlocked) {
    return (
      <AdminLock
        pinSet={data.adminPinSet}
        invalidate={invalidate}
        notify={notify}
      />
    );
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const receivedToday = data.orders
    .filter(
      (o) =>
        o.paymentStatus === "pago" &&
        o.paidAtMs != null &&
        o.paidAtMs >= today.getTime(),
    )
    .reduce((sum, o) => sum + o.totalCents, 0);
  const awaitingPayment = data.orders
    .filter((o) => o.paymentStatus === "aguardando" && o.status !== "cancelado")
    .reduce((sum, o) => sum + o.totalCents, 0);
  const newCount = data.orders.filter((o) => o.status === "novo").length;

  return (
    <section className="mt-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-semibold text-[var(--dim)]">
          <LockOpen size={17} aria-hidden /> Painel ADM destravado
        </p>
        <button
          type="button"
          onClick={() => lock.mutate()}
          disabled={lock.isPending}
          className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold disabled:opacity-60"
        >
          <Lock size={15} aria-hidden /> Travar painel
        </button>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <StatCard label="Recebido hoje" value={brl(receivedToday)} accent />
        <StatCard label="Aguardando pgto" value={brl(awaitingPayment)} />
        <StatCard label="Pedidos novos" value={String(newCount)} />
      </div>

      <div className="mt-5 grid grid-cols-3 gap-2" role="tablist" aria-label="Gerenciar">
        <ManageTab
          label="Pedidos"
          icon={<ClipboardList size={17} />}
          selected={tab === "pedidos"}
          badge={newCount}
          onClick={() => setTab("pedidos")}
        />
        <ManageTab
          label="Produtos"
          icon={<Package size={17} />}
          selected={tab === "produtos"}
          onClick={() => setTab("produtos")}
        />
        <ManageTab
          label="Minha loja"
          icon={<Store size={17} />}
          selected={tab === "loja"}
          onClick={() => setTab("loja")}
        />
      </div>

      {tab === "pedidos" && (
        <OrdersList orders={data.orders} invalidate={invalidate} notify={notify} />
      )}
      {tab === "produtos" && (
        <div className="mt-5">
          <button
            type="button"
            onClick={() => {
              setPrefillName("");
              setEditing("new");
            }}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[linear-gradient(135deg,#0066ff,#00a3ff)] py-3.5 font-bold text-white shadow-lg shadow-blue-500/25 transition hover:brightness-110 active:scale-[0.98]"
          >
            <Plus size={19} /> Novo produto
          </button>

          {data.products.some((p) => !p.imageUrl) && (
            <p
              role="status"
              className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
            >
              Tem produto sem foto na vitrine (marcado “Sem foto” abaixo). A
              foto colocada antes não foi salva pela loja, então precisa
              colocar de novo: toque em Editar no produto, Adicionar foto e
              salvar. Agora a foto entra junto com o produto — se algo falhar,
              aparece aviso na hora.
            </p>
          )}

          {data.products.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-[var(--dim)]">
                Nenhum produto ainda. Comece por um destes ou crie o seu:
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {["Capinha", "Carregador", "Fone Bluetooth", "Película", "Cabo USB"].map(
                  (name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        setPrefillName(name);
                        setEditing("new");
                      }}
                      className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-semibold"
                    >
                      + {name}
                    </button>
                  ),
                )}
              </div>
            </div>
          ) : (
            <ul className="mt-4 space-y-3">
              {data.products.map((product) => (
                <li
                  key={product.id}
                  className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3"
                >
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[var(--surface-2)]">
                    <ProductPhoto src={product.imageUrl} alt={product.name} iconSize={20} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">
                      {product.name}
                      {!product.active && (
                        <span className="ml-2 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-xs font-semibold text-[var(--dim)]">
                          Oculto
                        </span>
                      )}
                      {!product.imageUrl && (
                        <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-[var(--amber)]">
                          Sem foto
                        </span>
                      )}
                    </p>
                    <p className="money text-sm text-[var(--dim)]">
                      {brl(product.priceCents)}
                      {product.category ? ` · ${product.category}` : ""}
                      {product.stock != null
                        ? ` · estoque: ${product.stock}`
                        : " · sem controle de estoque"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditing(product)}
                    aria-label={`Editar ${product.name}`}
                    className="flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-sm font-semibold"
                  >
                    <Pencil size={15} /> Editar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {tab === "loja" && (
        <SettingsForm
          settings={data.settings}
          invalidate={invalidate}
          notify={notify}
        />
      )}

      {editing && (
        <ProductForm
          product={editing === "new" ? null : editing}
          prefillName={prefillName}
          categories={[
            ...new Set(data.products.map((p) => p.category).filter(Boolean)),
          ]}
          onClose={() => setEditing(null)}
          invalidate={invalidate}
          notify={notify}
        />
      )}
    </section>
  );
}

function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="anim-rise rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">
        {label}
      </p>
      <p
        className={`money font-display mt-1 text-2xl font-bold leading-none ${
          accent ? "text-[var(--accent-strong)]" : ""
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function ManageTab({
  label,
  icon,
  selected,
  badge,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  selected: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onClick}
      className={
        selected
          ? "relative flex items-center justify-center gap-1.5 rounded-full bg-[linear-gradient(135deg,#0066ff,#00a3ff)] py-2.5 text-sm font-bold text-white shadow-md shadow-blue-500/25 transition active:scale-95"
          : "relative flex items-center justify-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] py-2.5 text-sm font-semibold text-[var(--dim)]"
      }
    >
      {icon}
      {label}
      {badge != null && badge > 0 && (
        <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-xs font-bold text-white">
          {badge}
        </span>
      )}
    </button>
  );
}

// -------------------------------------------------------------------- orders

function OrdersList({
  orders,
  invalidate,
  notify,
}: {
  orders: Order[];
  invalidate: () => void;
  notify: (message: string) => void;
}) {
  const [filter, setFilter] = useState<Order["status"] | "todos" | "aguardando">(
    "todos",
  );
  const visible =
    filter === "todos"
      ? orders
      : filter === "aguardando"
        ? orders.filter(
            (o) => o.paymentStatus === "aguardando" && o.status !== "cancelado",
          )
        : orders.filter((o) => o.status === filter);

  if (orders.length === 0) {
    return (
      <p className="py-12 text-center text-[var(--dim)]">
        Nenhum pedido ainda. Quando um cliente fechar uma compra na vitrine, o
        pedido aparece aqui.
      </p>
    );
  }

  return (
    <div className="mt-5">
      <div className="flex flex-wrap gap-2">
        <CategoryChip
          label="Todos"
          selected={filter === "todos"}
          onClick={() => setFilter("todos")}
        />
        <CategoryChip
          label="Aguardando pagamento"
          selected={filter === "aguardando"}
          onClick={() => setFilter("aguardando")}
        />
        {(Object.keys(STATUS_LABEL) as Order["status"][]).map((status) => (
          <CategoryChip
            key={status}
            label={STATUS_LABEL[status]}
            selected={filter === status}
            onClick={() => setFilter(status)}
          />
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="py-10 text-center text-[var(--dim)]">
          Nenhum pedido com esse status.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {visible.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              invalidate={invalidate}
              notify={notify}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

const VERIFY_CHECKS: Record<Order["paymentMethod"], string[]> = {
  pix: [
    "Conferi no app do meu banco (não só no comprovante do cliente)",
    "O valor que caiu é exatamente o total do pedido",
    "O nome de quem pagou e a hora do Pix batem com o pedido",
  ],
  cartao_debito: [
    "A maquininha aprovou a venda no débito",
    "O valor aprovado é exatamente o total do pedido",
  ],
  cartao_credito: [
    "A maquininha aprovou a venda no crédito",
    "O valor aprovado é exatamente o total do pedido",
  ],
  dinheiro: ["Recebi o dinheiro em mãos e conferi o valor"],
  combinar: ["Recebi o pagamento combinado com o cliente"],
};

function OrderCard({
  order,
  invalidate,
  notify,
}: {
  order: Order;
  invalidate: () => void;
  notify: (message: string) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [checks, setChecks] = useState<boolean[]>([]);
  const [payNote, setPayNote] = useState("");
  const [confirmFraud, setConfirmFraud] = useState(false);
  const [confirmDeliverUnpaid, setConfirmDeliverUnpaid] = useState(false);
  const { token: adminToken } = useContext(AdminSession);

  const setStatus = useMutation({
    mutationFn: (status: Order["status"]) =>
      api.setOrderStatus({ adminToken, id: order.id, status }),
    onSuccess: (_data, status) => {
      notify(`Pedido #${order.id} marcado como ${STATUS_LABEL[status].toLowerCase()}.`);
      invalidate();
    },
    onError: (err) =>
      notify(err instanceof Error ? err.message : "Não consegui mudar o status."),
  });

  const setPayment = useMutation({
    mutationFn: (input: {
      paymentStatus: Order["paymentStatus"];
      note: string;
    }) => api.setPaymentStatus({ adminToken, id: order.id, ...input }),
    onSuccess: (_data, input) => {
      notify(
        input.paymentStatus === "pago"
          ? `Pagamento do pedido #${order.id} conferido.`
          : input.paymentStatus === "recusado"
            ? `Pedido #${order.id} marcado como pagamento não caiu.`
            : `Pedido #${order.id} voltou para aguardando pagamento.`,
      );
      setVerifyOpen(false);
      setConfirmFraud(false);
      invalidate();
    },
    onError: (err) =>
      notify(err instanceof Error ? err.message : "Não consegui registrar a conferência."),
  });

  const deleteOrder = useMutation({
    mutationFn: () => api.deleteOrder({ adminToken, id: order.id }),
    onSuccess: () => {
      notify(`Pedido #${order.id} apagado.`);
      invalidate();
    },
    onError: (err) =>
      notify(err instanceof Error ? err.message : "Não consegui apagar o pedido."),
  });

  const phoneDigits = order.customerPhone.replace(/\D/g, "");
  const customerWhats =
    phoneDigits.length >= 10
      ? `https://wa.me/${phoneDigits.length <= 11 ? `55${phoneDigits}` : phoneDigits}`
      : null;

  const nextActions: { status: Order["status"]; label: string; primary?: boolean }[] =
    order.status === "novo"
      ? [
          { status: "confirmado", label: "Confirmar pedido", primary: true },
          { status: "cancelado", label: "Cancelar" },
        ]
      : order.status === "confirmado"
        ? [
            { status: "entregue", label: "Marcar entregue", primary: true },
            { status: "cancelado", label: "Cancelar" },
          ]
        : order.status === "entregue"
          ? [{ status: "confirmado", label: "Voltar para confirmado" }]
          : [{ status: "novo", label: "Reabrir pedido" }];

  const verifyChecks = VERIFY_CHECKS[order.paymentMethod];
  const allChecked =
    checks.length === verifyChecks.length && checks.every(Boolean);
  const paymentColor =
    order.paymentStatus === "pago"
      ? "var(--whats)"
      : order.paymentStatus === "recusado"
        ? "var(--danger)"
        : "var(--amber)";

  function handleStatus(status: Order["status"]) {
    if (
      status === "entregue" &&
      order.paymentStatus !== "pago" &&
      !confirmDeliverUnpaid
    ) {
      setConfirmDeliverUnpaid(true);
      return;
    }
    setConfirmDeliverUnpaid(false);
    setStatus.mutate(status);
  }

  return (
    <li className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="font-semibold">
            #{order.id} · {order.customerName}
          </p>
          <p className="text-sm text-[var(--dim)]">
            {formatDateTime(order.createdAtMs)} ·{" "}
            {order.fulfillment === "entrega" ? "Entrega" : "Retirada"} ·{" "}
            {PAYMENT_LABEL[order.paymentMethod]}
          </p>
        </div>
        <span
          className="shrink-0 rounded-full px-2.5 py-1 text-xs font-bold"
          style={{
            color: STATUS_COLOR[order.status],
            border: `1px solid ${STATUS_COLOR[order.status]}`,
          }}
        >
          {STATUS_LABEL[order.status]}
        </span>
      </div>

      <ul className="mt-3 space-y-1 text-sm">
        {order.items.map((item) => (
          <li key={item.id} className="flex justify-between gap-3">
            <span>
              {item.qty}x {item.description}
            </span>
            <span className="money text-[var(--dim)]">
              {brl(item.qty * item.unitPriceCents)}
            </span>
          </li>
        ))}
      </ul>

      {order.address && (
        <p className="mt-2 text-sm text-[var(--dim)]">Endereço: {order.address}</p>
      )}
      {order.notes && (
        <p className="mt-1 text-sm text-[var(--dim)]">Obs.: {order.notes}</p>
      )}

      <div className="mt-3 flex items-baseline justify-between border-t border-[var(--border)] pt-3">
        <span className="text-sm text-[var(--dim)]">Total</span>
        <span className="money font-display text-2xl font-bold">
          {brl(order.totalCents)}
        </span>
      </div>

      {/* Conferência do pagamento */}
      <div
        className="mt-3 rounded-xl border p-3"
        style={{ borderColor: paymentColor }}
      >
        <p className="flex items-center gap-2 font-bold" style={{ color: paymentColor }}>
          {order.paymentStatus === "pago" ? <Check size={17} /> : null}
          {PAYMENT_STATUS_LABEL[order.paymentStatus]}
          {order.paymentStatus === "pago" && order.paidAtMs != null && (
            <span className="text-sm font-medium text-[var(--dim)]">
              em {formatDateTime(order.paidAtMs)}
            </span>
          )}
        </p>
        {order.paymentNote && (
          <p className="mt-1 text-sm text-[var(--dim)]">
            Anotação: {order.paymentNote}
          </p>
        )}

        {order.status !== "cancelado" && order.paymentStatus !== "pago" && !verifyOpen && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setChecks(verifyChecks.map(() => false));
                setPayNote("");
                setVerifyOpen(true);
              }}
              aria-label={`Conferir pagamento do pedido ${order.id}`}
              className="rounded-full bg-[var(--whats)] px-4 py-2.5 text-sm font-bold text-[var(--on-whats)]"
            >
              Conferir pagamento
            </button>
            {confirmFraud ? (
              <button
                type="button"
                disabled={setPayment.isPending}
                onClick={() =>
                  setPayment.mutate({ paymentStatus: "recusado", note: payNote })
                }
                aria-label={`Confirmar que o pagamento do pedido ${order.id} não caiu`}
                className="rounded-full bg-[var(--danger)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
              >
                Não caiu mesmo
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmFraud(true)}
                aria-label={`Marcar pagamento do pedido ${order.id} como não caiu`}
                className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--dim)]"
              >
                Não caiu / fraude
              </button>
            )}
          </div>
        )}

        {verifyOpen && (
          <div className="mt-3 space-y-2.5">
            <p className="text-sm text-[var(--dim)]">
              Antes de entregar, confira de verdade — comprovante pode ser
              falso. Marque o que você checou:
            </p>
            {verifyChecks.map((label, index) => (
              <label
                key={label}
                className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-sm"
              >
                <input
                  type="checkbox"
                  checked={checks[index] ?? false}
                  onChange={(event) =>
                    setChecks((prev) => {
                      const next = [...prev];
                      next[index] = event.target.checked;
                      return next;
                    })
                  }
                  aria-label={label}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[#25d366]"
                />
                <span>{label}</span>
              </label>
            ))}
            <input
              {...FIELDS.setPaymentStatus.note} aria-label="Código do comprovante ou anotação da conferência"
              value={payNote}
              onChange={(event) => setPayNote(event.target.value)}
              placeholder="Código do comprovante / anotação (opcional)"
              className={inputClass}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!allChecked || setPayment.isPending}
                onClick={() =>
                  setPayment.mutate({ paymentStatus: "pago", note: payNote.trim() })
                }
                aria-label={`Confirmar pagamento conferido do pedido ${order.id}`}
                className="rounded-full bg-[var(--whats)] px-4 py-2.5 text-sm font-bold text-[var(--on-whats)] disabled:opacity-40"
              >
                Pagamento conferido
              </button>
              <button
                type="button"
                onClick={() => setVerifyOpen(false)}
                className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--dim)]"
              >
                Voltar
              </button>
            </div>
            {!allChecked && (
              <p className="text-xs text-[var(--dim)]">
                Marque todas as conferências para liberar o botão.
              </p>
            )}
          </div>
        )}

        {order.paymentStatus === "pago" && (
          <button
            type="button"
            disabled={setPayment.isPending}
            onClick={() =>
              setPayment.mutate({ paymentStatus: "aguardando", note: "" })
            }
            aria-label={`Desfazer conferência de pagamento do pedido ${order.id}`}
            className="mt-2 px-1 py-1 text-sm font-semibold text-[var(--dim)]"
          >
            Desfazer conferência
          </button>
        )}
      </div>

      {confirmDeliverUnpaid && (
        <p role="alert" className="mt-3 text-sm font-semibold text-[var(--amber)]">
          Atenção: o pagamento deste pedido ainda não foi conferido. Toque em
          “Marcar entregue” de novo só se tiver certeza.
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {nextActions.map((action) => (
          <button
            key={action.status}
            type="button"
            disabled={setStatus.isPending}
            onClick={() => handleStatus(action.status)}
            aria-label={`${action.label} — pedido ${order.id}`}
            className={
              action.primary
                ? "rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--on-accent)] disabled:opacity-60"
                : "rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--dim)] disabled:opacity-60"
            }
          >
            {action.label}
          </button>
        ))}
        {customerWhats && (
          <a
            href={customerWhats}
            target="_blank"
            rel="noreferrer"
            aria-label={`Chamar ${order.customerName} no WhatsApp`}
            className="flex items-center gap-1.5 rounded-full bg-[var(--whats)] px-4 py-2.5 text-sm font-bold text-[var(--on-whats)]"
          >
            <MessageCircle size={15} /> Cliente
          </a>
        )}
        {confirmDelete ? (
          <button
            type="button"
            disabled={deleteOrder.isPending}
            onClick={() => deleteOrder.mutate()}
            aria-label={`Confirmar apagar pedido ${order.id}`}
            className="rounded-full bg-[var(--danger)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
          >
            Apagar mesmo?
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            aria-label={`Apagar pedido ${order.id}`}
            className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--dim)]"
          >
            <Trash2 size={15} /> Apagar
          </button>
        )}
      </div>
    </li>
  );
}

// ------------------------------------------------------------------ products

function ProductForm({
  product,
  prefillName,
  categories,
  onClose,
  invalidate,
  notify,
}: {
  product: Product | null;
  prefillName: string;
  categories: string[];
  onClose: () => void;
  invalidate: () => void;
  notify: (message: string) => void;
}) {
  const [name, setName] = useState(product?.name ?? prefillName);
  const [description, setDescription] = useState(product?.description ?? "");
  const [category, setCategory] = useState(product?.category ?? "");
  const [price, setPrice] = useState(moneyInput(product?.priceCents ?? null));
  const [compareAt, setCompareAt] = useState(moneyInput(product?.compareAtCents ?? null));
  const [trackStock, setTrackStock] = useState(product?.stock != null);
  const [stock, setStock] = useState(
    product?.stock != null ? String(product.stock) : "",
  );
  const [active, setActive] = useState(product?.active ?? true);
  const [featured, setFeatured] = useState(product?.featured ?? false);
  const [image, setImage] = useState<{ dataBase64: string; mimeType: string } | null>(
    null,
  );
  const [imagePreview, setImagePreview] = useState<string | null>(
    product?.imageUrl ?? null,
  );
  const [removeImage, setRemoveImage] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { token: adminToken } = useContext(AdminSession);

  const save = useMutation({
    mutationFn: (input: { priceCents: number; compareAtCents: number | null }) =>
      api.saveProduct({
        adminToken,
        id: product?.id ?? null,
        name: name.trim(),
        description: description.trim(),
        category: category.trim(),
        priceCents: input.priceCents,
        compareAtCents: input.compareAtCents,
        stock: trackStock ? Math.max(0, Math.floor(Number(stock) || 0)) : null,
        active,
        featured,
        image,
        removeImage,
      }),
    onSuccess: (result) => {
      invalidate();
      // Confere a foto de verdade: se escolheu foto e ela não voltou
      // salva, o formulário fica aberto com o aviso em vez de fingir
      // que deu certo.
      if (image && !result.imageUrl) {
        setPhotoError(
          "O produto salvou, mas a foto não entrou. Toque em Trocar foto, escolha de novo e salve outra vez.",
        );
        return;
      }
      notify(
        image
          ? "Produto salvo com foto na vitrine!"
          : product
            ? "Produto atualizado."
            : "Produto cadastrado na vitrine!",
      );
      onClose();
    },
    onError: (err) =>
      setError(err instanceof Error ? err.message : "Não consegui salvar o produto."),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteProduct({ adminToken, id: product?.id ?? 0 }),
    onSuccess: () => {
      notify("Produto apagado.");
      invalidate();
      onClose();
    },
    onError: (err) =>
      setError(err instanceof Error ? err.message : "Não consegui apagar o produto."),
  });

  function submit() {
    if (photoBusy) {
      setPhotoError("Espera a foto terminar de carregar e salva de novo.");
      return;
    }
    if (!name.trim()) {
      setError("Dê um nome ao produto.");
      return;
    }
    const priceCents = parseMoney(price);
    if (priceCents == null) {
      setError("Informe o preço, ex.: 29,90.");
      return;
    }
    const compareAtCents = compareAt.trim() ? parseMoney(compareAt) : null;
    if (compareAt.trim() && compareAtCents == null) {
      setError("O preço antigo está inválido, ex.: 49,90.");
      return;
    }
    setError("");
    save.mutate({ priceCents, compareAtCents });
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError("");
    try {
      const converted = await fileToPhoto(file);
      setImage(converted);
      setImagePreview(
        `data:${converted.mimeType};base64,${converted.dataBase64}`,
      );
      setRemoveImage(false);
      setError("");
    } catch (err) {
      // Aviso colado no botão da foto, não escondido no fim do formulário.
      setPhotoError(
        err instanceof Error
          ? err.message
          : "Não consegui ler essa foto. Tente outra.",
      );
    } finally {
      setPhotoBusy(false);
      // Limpa o campo para escolher a mesma foto de novo também funcionar.
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <Sheet title={product ? "Editar produto" : "Novo produto"} onClose={onClose}>
      <div className="space-y-4">
        <div>
          <span className="mb-1.5 block text-sm font-semibold text-[var(--dim)]">
            Foto do produto
          </span>
          <div className="flex items-center gap-3">
            <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-[var(--surface-2)]">
              {imagePreview ? (
                <img
                  src={imagePreview}
                  alt="Foto do produto"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[var(--dim)]">
                  <Camera size={26} aria-hidden />
                </div>
              )}
            </div>
            <div className="space-y-2">
              <button
                type="button"
                disabled={photoBusy}
                onClick={() => fileRef.current?.click()}
                className="rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--on-accent)] disabled:opacity-60"
              >
                {photoBusy
                  ? "Carregando foto…"
                  : imagePreview
                    ? "Trocar foto"
                    : "Adicionar foto"}
              </button>
              {imagePreview && !photoBusy && (
                <button
                  type="button"
                  onClick={() => {
                    setImage(null);
                    setImagePreview(null);
                    setRemoveImage(true);
                    setPhotoError("");
                  }}
                  className="block px-2 py-1 text-sm font-semibold text-[var(--dim)]"
                >
                  Remover foto
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              aria-label="Escolher foto do produto"
              className="hidden"
              onChange={(event) => void pickPhoto(event.target.files?.[0])}
            />
          </div>
          {photoError && (
            <p role="alert" className="mt-2 text-sm font-semibold text-[var(--danger)]">
              {photoError}
            </p>
          )}
          {image && !photoError && (
            <p className="mt-2 text-sm font-semibold text-[var(--whats)]">
              Foto pronta — ela entra na vitrine quando você salvar.
            </p>
          )}
        </div>

        <Field label="Nome do produto">
          <input
            {...FIELDS.saveProduct.name} aria-label="Nome do produto"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ex.: Capinha anti-impacto iPhone 13"
            className={inputClass}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Preço (R$)">
            <input
              aria-label="Preço em reais"
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              placeholder="29,90"
              inputMode="decimal"
              className={inputClass}
            />
          </Field>
          <Field label="Preço antigo (opcional)" hint="Mostra como promoção.">
            <input
              aria-label="Preço antigo em reais"
              value={compareAt}
              onChange={(event) => setCompareAt(event.target.value)}
              placeholder="49,90"
              inputMode="decimal"
              className={inputClass}
            />
          </Field>
        </div>

        <Field label="Categoria (opcional)">
          <input
            {...FIELDS.saveProduct.category} aria-label="Categoria do produto"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            placeholder="Ex.: Capinhas, Áudio, Carregadores"
            className={inputClass}
            list="categorias-existentes"
          />
          <datalist id="categorias-existentes">
            {categories.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </Field>

        <Field label="Descrição (opcional)">
          <textarea
            {...FIELDS.saveProduct.description} aria-label="Descrição do produto"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Detalhes que ajudam a vender: modelo, cor, garantia…"
            rows={3}
            className={inputClass}
          />
        </Field>

        <Toggle
          label="Controlar estoque"
          hint="Desligado = sempre disponível para pedir."
          checked={trackStock}
          onChange={setTrackStock}
        />
        {trackStock && (
          <Field label="Quantidade em estoque">
            <input
              aria-label="Quantidade em estoque"
              value={stock}
              onChange={(event) => setStock(event.target.value.replace(/\D/g, ""))}
              placeholder="10"
              inputMode="numeric"
              className={inputClass}
            />
          </Field>
        )}

        <Toggle
          label="Mostrar na vitrine"
          hint="Desligado esconde o produto dos clientes."
          checked={active}
          onChange={setActive}
        />
        <Toggle
          label="Produto em destaque"
          hint="Aparece primeiro, com selo de destaque."
          checked={featured}
          onChange={setFeatured}
        />

        {error && (
          <p role="alert" className="text-sm font-semibold text-[var(--danger)]">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={submit}
          disabled={save.isPending || photoBusy}
          className="w-full rounded-full bg-[var(--accent)] py-3.5 text-lg font-bold text-[var(--on-accent)] disabled:opacity-60"
        >
          {photoBusy
            ? "Carregando foto…"
            : save.isPending
              ? "Salvando…"
            : product
              ? "Salvar alterações"
              : "Colocar à venda"}
        </button>

        {product &&
          (confirmDelete ? (
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
              className="w-full rounded-full bg-[var(--danger)] py-3 font-bold text-white disabled:opacity-60"
            >
              Apagar mesmo? Não tem volta.
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="flex w-full items-center justify-center gap-2 py-2 font-semibold text-[var(--danger)]"
            >
              <Trash2 size={16} /> Apagar produto
            </button>
          ))}
      </div>
    </Sheet>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left"
    >
      <span>
        <span className="block font-semibold">{label}</span>
        {hint && <span className="block text-sm text-[var(--dim)]">{hint}</span>}
      </span>
      <span
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
          checked ? "bg-[var(--accent)]" : "bg-[var(--surface-2)]"
        }`}
      >
        <span
          className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${
            checked ? "left-6" : "left-1"
          }`}
        />
      </span>
    </button>
  );
}

// ------------------------------------------------------------------ settings

function SettingsForm({
  settings,
  invalidate,
  notify,
}: {
  settings: Store["settings"];
  invalidate: () => void;
  notify: (message: string) => void;
}) {
  const [storeName, setStoreName] = useState(settings.storeName);
  const [tagline, setTagline] = useState(settings.tagline);
  const [whatsapp, setWhatsapp] = useState(settings.whatsapp);
  const [pixKey, setPixKey] = useState(settings.pixKey);
  const [error, setError] = useState("");
  const { token: adminToken, setToken: setAdminToken } =
    useContext(AdminSession);
  const [newPin, setNewPin] = useState("");
  const [pinError, setPinError] = useState("");

  const changePin = useMutation({
    mutationFn: () =>
      api.setAdminPin({ pin: newPin, currentPin: null, adminToken }),
    onSuccess: (result) => {
      setAdminToken(result.adminToken);
      setNewPin("");
      setPinError("");
      notify("Senha do ADM trocada.");
      invalidate();
    },
    onError: (err) =>
      setPinError(
        err instanceof Error ? err.message : "Não consegui trocar a senha.",
      ),
  });

  const save = useMutation({
    mutationFn: () =>
      api.saveSettings({
        adminToken,
        storeName: storeName.trim(),
        tagline: tagline.trim(),
        whatsapp: whatsapp.trim(),
        pixKey: pixKey.trim(),
      }),
    onSuccess: () => {
      notify("Configurações da loja salvas.");
      invalidate();
    },
    onError: (err) =>
      setError(err instanceof Error ? err.message : "Não consegui salvar."),
  });

  return (
    <div className="mt-5 space-y-4">
      <Field label="Nome da loja">
        <input
          {...FIELDS.saveSettings.storeName} aria-label="Nome da loja"
          value={storeName}
          onChange={(event) => setStoreName(event.target.value)}
          className={inputClass}
        />
      </Field>
      <Field label="Frase da loja (opcional)">
        <input
          {...FIELDS.saveSettings.tagline} aria-label="Frase da loja"
          value={tagline}
          onChange={(event) => setTagline(event.target.value)}
          placeholder="Ex.: Capinhas, carregadores e fones com garantia"
          className={inputClass}
        />
      </Field>
      <Field
        label="WhatsApp da loja (com DDD)"
        hint="O cliente fecha o pedido e cai direto na sua conversa."
      >
        <input
          {...FIELDS.saveSettings.whatsapp} aria-label="WhatsApp da loja com DDD"
          value={whatsapp}
          onChange={(event) => setWhatsapp(event.target.value)}
          placeholder="(21) 99999-9999"
          inputMode="tel"
          className={inputClass}
        />
      </Field>
      <Field
        label="Chave Pix (opcional)"
        hint="Aparece para o cliente que escolher pagar no Pix."
      >
        <input
          {...FIELDS.saveSettings.pixKey} aria-label="Chave Pix da loja"
          value={pixKey}
          onChange={(event) => setPixKey(event.target.value)}
          placeholder="CPF, telefone, e-mail ou chave aleatória"
          className={inputClass}
        />
      </Field>

      {error && (
        <p role="alert" className="text-sm font-semibold text-[var(--danger)]">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => {
          if (!storeName.trim()) {
            setError("Dê um nome à loja.");
            return;
          }
          setError("");
          save.mutate();
        }}
        disabled={save.isPending}
        className="w-full rounded-full bg-[var(--accent)] py-3.5 text-lg font-bold text-[var(--on-accent)] disabled:opacity-60"
      >
        {save.isPending ? "Salvando…" : "Salvar configurações"}
      </button>

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="flex items-center gap-2 font-semibold">
          <Lock size={17} aria-hidden /> Senha do painel ADM
        </p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Só você, dono da loja, entra no Gerenciar — e só com esta senha.
          Ela fica guardada embaralhada, nunca em texto puro.
        </p>
        <div className="mt-3 space-y-3">
          <Field label="Nova senha do ADM">
            <input
              {...FIELDS.setAdminPin.pin}
              aria-label="Nova senha do ADM"
              type="password"
              autoComplete="new-password"
              value={newPin}
              onChange={(event) => setNewPin(event.target.value)}
              placeholder="Pelo menos 6 caracteres"
              className={inputClass}
            />
          </Field>
          {pinError && (
            <p role="alert" className="text-sm font-semibold text-[var(--danger)]">
              {pinError}
            </p>
          )}
          <button
            type="button"
            disabled={changePin.isPending}
            onClick={() => {
              if (newPin.length < 6) {
                setPinError("A nova senha precisa de pelo menos 6 caracteres.");
                return;
              }
              setPinError("");
              changePin.mutate();
            }}
            className="w-full rounded-full border border-[var(--accent)] py-3 font-bold text-[var(--accent-strong)] disabled:opacity-60"
          >
            {changePin.isPending ? "Trocando…" : "Trocar senha do ADM"}
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
        <p className="font-semibold text-[var(--text)]">Como a loja vende</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Você cadastra os produtos com foto e preço.</li>
          <li>Compartilha a loja com os clientes (link na bio do Instagram, por exemplo).</li>
          <li>O cliente monta o carrinho e fecha o pedido: Pix, débito, crédito ou dinheiro.</li>
          <li>O pedido chega aqui em “Pedidos” e no seu WhatsApp. Você confirma e entrega.</li>
        </ol>
      </div>
    </div>
  );
}
