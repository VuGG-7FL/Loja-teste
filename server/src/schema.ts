// Drizzle schema for this space: a small online store (vitrine + pedidos).
//
// products  — what is for sale, with an optional photo in blob storage.
// orders    — customer orders placed from the storefront.
// order_items — snapshot lines of an order (name/price at purchase time).
// settings  — single-row store configuration (name, WhatsApp, Pix key).

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const products = sqliteTable("products", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  category: text("category").notNull().default(""),
  priceCents: integer("price_cents").notNull().default(0),
  compareAtCents: integer("compare_at_cents"),
  // null = estoque não controlado (sempre disponível)
  stock: integer("stock"),
  imageBlobKey: text("image_blob_key"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  featured: integer("featured", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const orders = sqliteTable("orders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  customerName: text("customer_name").notNull(),
  customerPhone: text("customer_phone").notNull().default(""),
  fulfillment: text("fulfillment", { enum: ["retirada", "entrega"] })
    .notNull()
    .default("retirada"),
  address: text("address").notNull().default(""),
  paymentMethod: text("payment_method", {
    enum: ["pix", "cartao_debito", "cartao_credito", "dinheiro", "combinar"],
  })
    .notNull()
    .default("combinar"),
  status: text("status", {
    enum: ["novo", "confirmado", "entregue", "cancelado"],
  })
    .notNull()
    .default("novo"),
  totalCents: integer("total_cents").notNull().default(0),
  // Conferência do pagamento pelo dono: só vira "pago" depois de checar
  // no banco/maquininha — comprovante de cliente não conta sozinho.
  paymentStatus: text("payment_status", {
    enum: ["aguardando", "pago", "recusado"],
  })
    .notNull()
    .default("aguardando"),
  paidAt: integer("paid_at", { mode: "timestamp_ms" }),
  paymentNote: text("payment_note").notNull().default(""),
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const orderItems = sqliteTable("order_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: integer("order_id").notNull(),
  productId: integer("product_id"),
  description: text("description").notNull(),
  qty: integer("qty").notNull().default(1),
  unitPriceCents: integer("unit_price_cents").notNull().default(0),
});

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  storeName: text("store_name").notNull().default("Lokness Informática"),
  tagline: text("tagline").notNull().default(""),
  whatsapp: text("whatsapp").notNull().default(""),
  pixKey: text("pix_key").notNull().default(""),
  // Login do painel ADM: só o hash da senha (com sal) e o hash da sessão
  // destravada ficam guardados — a senha em si nunca é salva.
  adminPinHash: text("admin_pin_hash"),
  adminPinSalt: text("admin_pin_salt"),
  adminSessionHash: text("admin_session_hash"),
  adminSessionExpiresAt: integer("admin_session_expires_at", {
    mode: "timestamp_ms",
  }),
});
