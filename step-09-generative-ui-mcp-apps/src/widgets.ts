import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { orderFormUri, ordersUri, salesUri } from "./order-contract";
import orders from "../dist/widgets/orders.html?raw";
import sales from "../dist/widgets/sales.html?raw";
import orderForm from "../dist/widgets/order-form.html?raw";

const widgets = [
  {
    name: "Orders table",
    description: "Browse individual orders by date, order ID, customer and PKR total. Page through results with the same filters.",
    uri: ordersUri,
    html: orders,
  },
  {
    name: "Sales chart",
    description: "Compare revenue by month, product or customer. Each bar includes the exact PKR amount, order count and units sold.",
    uri: salesUri,
    html: sales,
  },
  {
    name: "Order form",
    description: "Review a draft, edit the customer and product lines, then use Create order to submit and see the receipt.",
    uri: orderFormUri,
    html: orderForm,
  },
];

export function registerWidgets(server: McpServer) {
  for (const { name, description, uri, html } of widgets) {
    registerAppResource(server, name, uri, { description, mimeType: RESOURCE_MIME_TYPE }, async () => ({
      contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: html }],
    }));
  }
}
