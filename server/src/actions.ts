// Actions for the store: public storefront reads + order placement, and
// owner-only management (products, order status, store settings).
//
// Access model: anyone who can open the space can browse the catalog and
// place an order. Only the owner (ctx.viewer.isOwner) can change products,
// settings, or order status, and only the owner receives the orders list
// (it carries customer names/phones).

import {
  defineAction,
  z,
  type ActionsModule,
  type Ctx,
} from "@hatch/space-sdk";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

const productShape = z.object({
  id: z.number(),
  name: z.string(),
  description: z.string(),
  category: z.string(),
  priceCents: z.number(),
  compareAtCents: z.number().nullable(),
  stock: z.number().nullable(),
  imageUrl: z.string().nullable(),
  active: z.boolean(),
  featured: z.boolean(),
});

const orderShape = z.object({
  id: z.number(),
  customerName: z.string(),
  customerPhone: z.string(),
  fulfillment: z.enum(["retirada", "entrega"]),
  address: z.string(),
  paymentMethod: z.enum(["pix", "cartao_debito", "cartao_credito", "dinheiro", "combinar"]),
  status: z.enum(["novo", "confirmado", "entregue", "cancelado"]),
  totalCents: z.number(),
  paymentStatus: z.enum(["aguardando", "pago", "recusado"]),
  paidAtMs: z.number().nullable(),
  paymentNote: z.string(),
  notes: z.string(),
  createdAtMs: z.number(),
  items: z.array(
    z.object({
      id: z.number(),
      productId: z.number().nullable(),
      description: z.string(),
      qty: z.number(),
      unitPriceCents: z.number(),
    }),
  ),
});

const settingsShape = z.object({
  storeName: z.string(),
  tagline: z.string(),
  whatsapp: z.string(),
  pixKey: z.string(),
});

function isOwner(ctx: Ctx): boolean {
  // Só o dono verificado gerencia. Sem viewer ou visitante por link
  // compartilhado enxerga apenas a vitrine e pode fazer pedidos — nunca
  // vê dados de clientes nem altera produtos, pedidos ou configurações.
  return ctx.viewer?.isOwner === true;
}

function requireOwner(ctx: Ctx): void {
  if (!isOwner(ctx)) {
    throw new Error("Só o dono da loja pode fazer isso.");
  }
}

// ------------------------------------------------------------ login do ADM
// Além de ser o dono verificado, o painel Gerenciar pede a senha do ADM.
// Só hashes (SHA-256 com sal) ficam guardados: nem a senha nem o código da
// sessão destravada são salvos em texto puro.

function randomHex(bytes: number): string {
  const values = new Uint8Array(bytes);
  crypto.getRandomValues(values);
  return [...values].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

type SettingsRow = typeof schema.settings.$inferSelect;

async function loadSettingsRow(ctx: Ctx): Promise<SettingsRow | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.id, 1))
    .limit(1);
  return rows[0] ?? null;
}

async function isAdminUnlocked(
  ctx: Ctx,
  adminToken: string | null | undefined,
): Promise<boolean> {
  if (!isOwner(ctx) || !adminToken) return false;
  const row = await loadSettingsRow(ctx);
  if (!row?.adminSessionHash || !row.adminSessionExpiresAt) return false;
  if (row.adminSessionExpiresAt.getTime() < Date.now()) return false;
  return (await sha256Hex(adminToken)) === row.adminSessionHash;
}

async function requireAdmin(
  ctx: Ctx,
  adminToken: string | null | undefined,
): Promise<void> {
  requireOwner(ctx);
  if (!(await isAdminUnlocked(ctx, adminToken))) {
    throw new Error("Painel ADM travado. Entre com a senha do ADM para continuar.");
  }
}

async function startAdminSession(ctx: Ctx): Promise<string> {
  const db = ctx.db<typeof schema>();
  const token = randomHex(32);
  const values = {
    adminSessionHash: await sha256Hex(token),
    adminSessionExpiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
  };
  const row = await loadSettingsRow(ctx);
  if (row) {
    await db
      .update(schema.settings)
      .set(values)
      .where(eq(schema.settings.id, 1));
  } else {
    await db.insert(schema.settings).values({ id: 1, ...values });
  }
  return token;
}

async function loadSettings(ctx: Ctx): Promise<z.infer<typeof settingsShape>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.id, 1))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return {
      storeName: "Lokness Informática",
      tagline: "",
      whatsapp: "",
      pixKey: "",
    };
  }
  return {
    storeName: row.storeName,
    tagline: row.tagline,
    whatsapp: row.whatsapp,
    pixKey: row.pixKey,
  };
}

type ProductRow = typeof schema.products.$inferSelect;

async function productOut(
  ctx: Ctx,
  row: ProductRow,
): Promise<z.infer<typeof productShape>> {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    priceCents: row.priceCents,
    compareAtCents: row.compareAtCents,
    stock: row.stock,
    imageUrl: row.imageBlobKey
      ? await ctx.blobs.getUrl(row.imageBlobKey).catch(() => null)
      : null,
    active: row.active,
    featured: row.featured,
  };
}

async function loadOrders(ctx: Ctx): Promise<z.infer<typeof orderShape>[]> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.orders)
    .orderBy(desc(schema.orders.id))
    .limit(300);
  if (rows.length === 0) return [];
  const items = await db
    .select()
    .from(schema.orderItems)
    .where(
      inArray(
        schema.orderItems.orderId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(schema.orderItems.id));
  return rows.map((row) => ({
    id: row.id,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    fulfillment: row.fulfillment,
    address: row.address,
    paymentMethod: row.paymentMethod,
    status: row.status,
    totalCents: row.totalCents,
    paymentStatus: row.paymentStatus,
    paidAtMs: row.paidAt ? row.paidAt.getTime() : null,
    paymentNote: row.paymentNote,
    notes: row.notes,
    createdAtMs: row.createdAt.getTime(),
    items: items
      .filter((i) => i.orderId === row.id)
      .map((i) => ({
        id: i.id,
        productId: i.productId,
        description: i.description,
        qty: i.qty,
        unitPriceCents: i.unitPriceCents,
      })),
  }));
}

// Restore (delta=+qty) or re-decrement (delta=-qty) tracked stock for an
// order's items, skipping products that were deleted or untracked.
async function stockStatements(
  ctx: Ctx,
  orderId: number,
  sign: 1 | -1,
): Promise<BatchItem<"sqlite">[]> {
  const db = ctx.db<typeof schema>();
  const items = await db
    .select()
    .from(schema.orderItems)
    .where(eq(schema.orderItems.orderId, orderId));
  const statements: BatchItem<"sqlite">[] = [];
  for (const item of items) {
    if (item.productId == null) continue;
    const rows = await db
      .select()
      .from(schema.products)
      .where(eq(schema.products.id, item.productId))
      .limit(1);
    const product = rows[0];
    if (!product || product.stock == null) continue;
    statements.push(
      db
        .update(schema.products)
        .set({
          stock: Math.max(0, product.stock + sign * item.qty),
          updatedAt: new Date(),
        })
        .where(eq(schema.products.id, product.id)),
    );
  }
  return statements;
}

async function runBatch(
  ctx: Ctx,
  statements: BatchItem<"sqlite">[],
): Promise<void> {
  const [first, ...rest] = statements;
  if (first) await ctx.db<typeof schema>().batch([first, ...rest]);
}

const imageInput = z.object({
  dataBase64: z.string().min(1).max(8_000_000),
  mimeType: z.string().min(1).max(80),
});

export const Actions = {
  getStore: defineAction({
    description:
      "Carrega a loja: configurações, produtos e pedidos (pedidos e produtos ocultos só para o dono com o painel ADM destravado pela senha).",
    request: z.object({
      adminToken: z.string().max(200).nullable().default(null),
    }),
    response: z.object({
      isOwner: z.boolean(),
      adminPinSet: z.boolean(),
      adminUnlocked: z.boolean(),
      settings: settingsShape,
      products: z.array(productShape),
      orders: z.array(orderShape),
    }),
    async handler(ctx, args) {
      const owner = isOwner(ctx);
      const unlocked = await isAdminUnlocked(ctx, args.adminToken);
      const row = owner ? await loadSettingsRow(ctx) : null;
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.products)
        .orderBy(desc(schema.products.featured), asc(schema.products.name));
      const visible = unlocked ? rows : rows.filter((r) => r.active);
      return {
        isOwner: owner,
        adminPinSet: owner ? Boolean(row?.adminPinHash) : false,
        adminUnlocked: unlocked,
        settings: await loadSettings(ctx),
        products: await Promise.all(visible.map((r) => productOut(ctx, r))),
        orders: unlocked ? await loadOrders(ctx) : [],
      };
    },
  }),

  setAdminPin: defineAction({
    description:
      "Cria a senha do painel ADM (primeira vez) ou troca a senha atual; só o dono, e a troca pede a senha atual ou sessão destravada.",
    request: z.object({
      pin: z
        .string()
        .min(6, "A senha do ADM precisa de pelo menos 6 caracteres.")
        .max(64),
      currentPin: z.string().max(64).nullable().default(null),
      adminToken: z.string().max(200).nullable().default(null),
    }),
    response: z.object({ adminToken: z.string() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const row = await loadSettingsRow(ctx);
      if (row?.adminPinHash && row.adminPinSalt) {
        const unlocked = await isAdminUnlocked(ctx, args.adminToken);
        const currentOk =
          args.currentPin != null &&
          (await sha256Hex(`${row.adminPinSalt}:${args.currentPin}`)) ===
            row.adminPinHash;
        if (!unlocked && !currentOk) {
          throw new Error("Senha atual do ADM incorreta.");
        }
      }
      const salt = randomHex(16);
      const values = {
        adminPinSalt: salt,
        adminPinHash: await sha256Hex(`${salt}:${args.pin}`),
      };
      if (row) {
        await db
          .update(schema.settings)
          .set(values)
          .where(eq(schema.settings.id, 1));
      } else {
        await db.insert(schema.settings).values({ id: 1, ...values });
      }
      const adminToken = await startAdminSession(ctx);
      ctx.invalidateQueries();
      return { adminToken };
    },
  }),

  unlockAdmin: defineAction({
    description:
      "Destrava o painel ADM com a senha do dono e devolve o código da sessão.",
    request: z.object({
      pin: z.string().min(1, "Informe a senha do ADM.").max(64),
    }),
    response: z.object({ adminToken: z.string() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const row = await loadSettingsRow(ctx);
      if (!row?.adminPinHash || !row.adminPinSalt) {
        throw new Error("Ainda não há senha do ADM. Crie uma para proteger o painel.");
      }
      const ok =
        (await sha256Hex(`${row.adminPinSalt}:${args.pin}`)) ===
        row.adminPinHash;
      if (!ok) {
        // Pequena espera para dificultar tentativa atrás de tentativa.
        await new Promise((resolve) => setTimeout(resolve, 600));
        throw new Error("Senha do ADM incorreta.");
      }
      const adminToken = await startAdminSession(ctx);
      ctx.invalidateQueries();
      return { adminToken };
    },
  }),

  lockAdmin: defineAction({
    description: "Trava o painel ADM, encerrando a sessão destravada.",
    request: z.object({
      adminToken: z.string().max(200).nullable().default(null),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      if (await isAdminUnlocked(ctx, args.adminToken)) {
        const db = ctx.db<typeof schema>();
        await db
          .update(schema.settings)
          .set({ adminSessionHash: null, adminSessionExpiresAt: null })
          .where(eq(schema.settings.id, 1));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveProduct: defineAction({
    description:
      "Cria ou edita um produto da loja (nome, preço, estoque, foto). Só o dono.",
    request: z.object({
      adminToken: z.string().max(200).nullable().default(null),
      id: z.number().int().positive().nullable(),
      name: z.string().trim().min(1, "Dê um nome ao produto.").max(120),
      description: z.string().trim().max(600).default(""),
      category: z.string().trim().max(60).default(""),
      priceCents: z.number().int().min(0).max(100_000_000),
      compareAtCents: z.number().int().min(0).max(100_000_000).nullable(),
      stock: z.number().int().min(0).max(1_000_000).nullable(),
      active: z.boolean(),
      featured: z.boolean(),
      image: imageInput.nullable(),
      removeImage: z.boolean().default(false),
    }),
    response: z.object({
      id: z.number(),
      imageUrl: z.string().nullable(),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();

      // A foto é guardada ANTES de gravar o produto, e a chave entra na
      // mesma gravação. Se a foto falhar, nada é salvo — nunca fica um
      // produto "sem imagem" achando que a foto entrou.
      let newImageKey: string | null = null;
      if (args.image) {
        const mime = args.image.mimeType;
        if (
          !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime)
        ) {
          throw new Error(
            "Essa foto está num formato que a loja não mostra. Escolha uma foto JPG, PNG ou WEBP.",
          );
        }
        let bytes: Uint8Array;
        try {
          bytes = Uint8Array.from(atob(args.image.dataBase64), (c) =>
            c.charCodeAt(0),
          );
        } catch {
          throw new Error("Não consegui ler essa foto. Escolha a foto de novo.");
        }
        if (bytes.length === 0) {
          throw new Error("Não consegui ler essa foto. Escolha a foto de novo.");
        }
        newImageKey = `products/${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 10)}`;
        try {
          await ctx.blobs.put(newImageKey, bytes, { contentType: mime });
        } catch {
          throw new Error(
            "Não consegui guardar a foto. Confira a internet e tente salvar de novo.",
          );
        }
      }

      const values = {
        name: args.name,
        description: args.description,
        category: args.category,
        priceCents: args.priceCents,
        compareAtCents:
          args.compareAtCents != null && args.compareAtCents > args.priceCents
            ? args.compareAtCents
            : null,
        stock: args.stock,
        active: args.active,
        featured: args.featured,
        updatedAt: new Date(),
      };

      let productId: number;
      let oldImageKey: string | null = null;
      let finalImageKey: string | null = newImageKey;
      try {
        if (args.id != null) {
          const rows = await db
            .select()
            .from(schema.products)
            .where(eq(schema.products.id, args.id))
            .limit(1);
          const existing = rows[0];
          if (!existing) throw new Error("Produto não encontrado.");
          oldImageKey = existing.imageBlobKey;
          if (!newImageKey && !args.removeImage) {
            finalImageKey = oldImageKey;
          }
          await db
            .update(schema.products)
            .set({ ...values, imageBlobKey: finalImageKey })
            .where(eq(schema.products.id, args.id));
          productId = args.id;
        } else {
          const [inserted] = await db
            .insert(schema.products)
            .values({ ...values, imageBlobKey: finalImageKey })
            .returning({ id: schema.products.id });
          if (!inserted) throw new Error("Não consegui salvar o produto.");
          productId = inserted.id;
        }
      } catch (err) {
        // Não deixa foto órfã se o produto não gravou.
        if (newImageKey) await ctx.blobs.delete(newImageKey).catch(() => {});
        throw err;
      }

      if (oldImageKey && oldImageKey !== finalImageKey) {
        await ctx.blobs.delete(oldImageKey).catch(() => {});
      }

      ctx.invalidateQueries();
      return {
        id: productId,
        imageUrl: finalImageKey
          ? await ctx.blobs.getUrl(finalImageKey).catch(() => null)
          : null,
      };
    },
  }),

  deleteProduct: defineAction({
    description: "Apaga um produto da loja. Só o dono com o ADM destravado.",
    request: z.object({
      adminToken: z.string().max(200).nullable().default(null),
      id: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.products)
        .where(eq(schema.products.id, args.id))
        .limit(1);
      const existing = rows[0];
      await db
        .delete(schema.products)
        .where(eq(schema.products.id, args.id));
      if (existing?.imageBlobKey) {
        await ctx.blobs.delete(existing.imageBlobKey).catch(() => {});
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveSettings: defineAction({
    description:
      "Salva as configurações da loja: nome, frase, WhatsApp e chave Pix. Só o dono.",
    request: z.object({
      adminToken: z.string().max(200).nullable().default(null),
      storeName: z.string().trim().min(1, "Dê um nome à loja.").max(80),
      tagline: z.string().trim().max(140).default(""),
      whatsapp: z.string().trim().max(30).default(""),
      pixKey: z.string().trim().max(140).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const values = {
        storeName: args.storeName,
        tagline: args.tagline,
        whatsapp: args.whatsapp.replace(/\D/g, ""),
        pixKey: args.pixKey,
      };
      const rows = await db
        .select({ id: schema.settings.id })
        .from(schema.settings)
        .where(eq(schema.settings.id, 1))
        .limit(1);
      if (rows[0]) {
        await db
          .update(schema.settings)
          .set(values)
          .where(eq(schema.settings.id, 1));
      } else {
        await db.insert(schema.settings).values({ id: 1, ...values });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  createOrder: defineAction({
    description:
      "Registra um pedido de cliente a partir do carrinho, com preços conferidos no servidor e baixa de estoque.",
    request: z.object({
      customerName: z.string().trim().min(1, "Informe seu nome.").max(80),
      customerPhone: z.string().trim().max(30).default(""),
      fulfillment: z.enum(["retirada", "entrega"]),
      address: z.string().trim().max(300).default(""),
      paymentMethod: z.enum(["pix", "cartao_debito", "cartao_credito", "dinheiro", "combinar"]),
      notes: z.string().trim().max(400).default(""),
      items: z
        .array(
          z.object({
            productId: z.number().int().positive(),
            qty: z.number().int().min(1).max(99),
          }),
        )
        .min(1, "O carrinho está vazio.")
        .max(60),
    }),
    response: z.object({
      orderId: z.number(),
      totalCents: z.number(),
      items: z.array(
        z.object({
          description: z.string(),
          qty: z.number(),
          unitPriceCents: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const phoneDigits = args.customerPhone.replace(/\D/g, "");
      if (phoneDigits.length < 10 || phoneDigits.length > 13) {
        throw new Error("Informe um WhatsApp válido com DDD para a loja confirmar o pedido.");
      }
      const db = ctx.db<typeof schema>();
      // Merge duplicate product lines.
      const wanted = new Map<number, number>();
      for (const item of args.items) {
        wanted.set(item.productId, (wanted.get(item.productId) ?? 0) + item.qty);
      }
      const rows = await db
        .select()
        .from(schema.products)
        .where(inArray(schema.products.id, [...wanted.keys()]));
      const byId = new Map(rows.map((r) => [r.id, r]));

      const lines: {
        productId: number;
        description: string;
        qty: number;
        unitPriceCents: number;
      }[] = [];
      let totalCents = 0;
      for (const [productId, qty] of wanted) {
        const product = byId.get(productId);
        if (!product || !product.active) {
          throw new Error("Um item do carrinho não está mais à venda.");
        }
        if (product.stock != null && product.stock < qty) {
          throw new Error(
            product.stock === 0
              ? `"${product.name}" esgotou.`
              : `Só restam ${product.stock} de "${product.name}".`,
          );
        }
        lines.push({
          productId,
          description: product.name,
          qty,
          unitPriceCents: product.priceCents,
        });
        totalCents += qty * product.priceCents;
      }

      // Baixa de estoque protegida: só decrementa se ainda houver saldo,
      // para dois pedidos ao mesmo tempo não venderem a mesma última unidade.
      const decremented: { id: number; qty: number }[] = [];
      let orderId: number;
      try {
        for (const line of lines) {
          const product = byId.get(line.productId);
          if (!product || product.stock == null) continue;
          const updated = await db
            .update(schema.products)
            .set({
              stock: sql`${schema.products.stock} - ${line.qty}`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(schema.products.id, product.id),
                gte(schema.products.stock, line.qty),
              ),
            )
            .returning({ id: schema.products.id });
          if (updated.length === 0) {
            throw new Error(`"${product.name}" acabou de esgotar.`);
          }
          decremented.push({ id: product.id, qty: line.qty });
        }

        const [order] = await db
          .insert(schema.orders)
          .values({
            customerName: args.customerName,
            customerPhone: args.customerPhone,
            fulfillment: args.fulfillment,
            address: args.fulfillment === "entrega" ? args.address : "",
            paymentMethod: args.paymentMethod,
            status: "novo",
            totalCents,
            paymentStatus: "aguardando",
            notes: args.notes,
          })
          .returning({ id: schema.orders.id });
        if (!order) throw new Error("Não consegui registrar o pedido.");
        orderId = order.id;

        await db.insert(schema.orderItems).values(
          lines.map((line) => ({ orderId, ...line })),
        );
      } catch (err) {
        for (const entry of decremented) {
          await db
            .update(schema.products)
            .set({
              stock: sql`${schema.products.stock} + ${entry.qty}`,
              updatedAt: new Date(),
            })
            .where(eq(schema.products.id, entry.id));
        }
        throw err;
      }

      ctx.invalidateQueries();
      return {
        orderId,
        totalCents,
        items: lines.map(({ description, qty, unitPriceCents }) => ({
          description,
          qty,
          unitPriceCents,
        })),
      };
    },
  }),

  setOrderStatus: defineAction({
    description:
      "Muda o status de um pedido (novo, confirmado, entregue, cancelado); cancelar devolve o estoque. Só o dono.",
    request: z.object({
      adminToken: z.string().max(200).nullable().default(null),
      id: z.number().int().positive(),
      status: z.enum(["novo", "confirmado", "entregue", "cancelado"]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, args.id))
        .limit(1);
      const order = rows[0];
      if (!order) throw new Error("Pedido não encontrado.");
      if (order.status !== args.status) {
        const statements: BatchItem<"sqlite">[] = [
          db
            .update(schema.orders)
            .set({ status: args.status })
            .where(eq(schema.orders.id, args.id)),
        ];
        if (args.status === "cancelado") {
          statements.push(...(await stockStatements(ctx, args.id, 1)));
        } else if (order.status === "cancelado") {
          statements.push(...(await stockStatements(ctx, args.id, -1)));
        }
        await runBatch(ctx, statements);
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setPaymentStatus: defineAction({
    description:
      "Registra a conferência do pagamento de um pedido (pago conferido, aguardando ou recusado), com anotação opcional como o código do comprovante. Só o dono.",
    request: z.object({
      adminToken: z.string().max(200).nullable().default(null),
      id: z.number().int().positive(),
      paymentStatus: z.enum(["aguardando", "pago", "recusado"]),
      note: z.string().trim().max(200).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.orders.id })
        .from(schema.orders)
        .where(eq(schema.orders.id, args.id))
        .limit(1);
      if (!rows[0]) throw new Error("Pedido não encontrado.");
      await db
        .update(schema.orders)
        .set({
          paymentStatus: args.paymentStatus,
          paidAt: args.paymentStatus === "pago" ? new Date() : null,
          paymentNote: args.note,
        })
        .where(eq(schema.orders.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteOrder: defineAction({
    description: "Apaga um pedido e devolve o estoque se ele não estava cancelado. Só o dono com o ADM destravado.",
    request: z.object({
      adminToken: z.string().max(200).nullable().default(null),
      id: z.number().int().positive(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireAdmin(ctx, args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.orders)
        .where(eq(schema.orders.id, args.id))
        .limit(1);
      const order = rows[0];
      if (!order) throw new Error("Pedido não encontrado.");
      const statements: BatchItem<"sqlite">[] = [];
      if (order.status !== "cancelado") {
        statements.push(...(await stockStatements(ctx, args.id, 1)));
      }
      statements.push(
        db.delete(schema.orderItems).where(eq(schema.orderItems.orderId, args.id)),
        db.delete(schema.orders).where(eq(schema.orders.id, args.id)),
      );
      await runBatch(ctx, statements);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
