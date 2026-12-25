import { z } from "zod";

export const ordersUri = "ui://stockroom/orders.html";
export const salesUri = "ui://stockroom/sales.html";
export const orderFormUri = "ui://stockroom/order-form.html";
export const id = z.string().trim().min(1).max(128).regex(/^[^\x00-\x1f]+$/);
export const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const cursor = z.string().min(1).max(1024).base64url();

export const orderFilters = z.strictObject({
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  customerId: id.optional(),
  productId: id.optional(),
  limit: z.int().min(1).max(50).optional(),
  cursor: cursor.optional(),
});

export const orderPage = z.object({
  orders: z.array(z.object({
    orderId: id,
    date: z.iso.date(),
    customerId: id,
    customer: z.string().max(100),
    total: decimal,
  })).max(50),
  currency: z.literal("PKR"),
  nextCursor: cursor.nullable(),
});

export type OrderPage = z.infer<typeof orderPage>;

export const groupBy = z.enum(["month", "product", "customer"]);
export const summary = z.object({
  groupBy, currency: z.literal("PKR"), truncated: z.boolean(),
  rows: z.array(z.object({
    key: id, label: z.string().max(100), revenue: decimal,
    orders: z.int().positive(), units: z.int().positive(),
  })).max(20),
});

export const orderInput = z.strictObject({
  customerId: id,
  items: z.array(z.strictObject({
    productId: id,
    quantity: z.int().min(1).max(1_000_000),
  })).min(1).max(50),
});

export const orderDraft = orderInput.partial();
export const receipt = z.strictObject({
  orderId: z.uuid(),
  date: z.iso.date(),
  lineCount: z.int().min(1).max(50),
  total: decimal,
  currency: z.literal("PKR"),
});

export type OrderDraft = z.infer<typeof orderDraft>;
export type OrderReceipt = z.infer<typeof receipt>;
export type SalesSummary = z.infer<typeof summary>;

export function hasDuplicateProducts(items: OrderDraft["items"]) {
  return items !== undefined && new Set(items.map(item => item.productId)).size !== items.length;
}
