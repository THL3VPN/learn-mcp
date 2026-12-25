import { App } from "@modelcontextprotocol/ext-apps";
import { useEffect, useState } from "react";
import { orderFilters, orderPage, type OrderPage } from "../src/order-contract";
import { connectWidget, formatTotal, readResult, type ToolResult } from "./host";
import { mount } from "./mount";
import "./orders.css";

const app = new App({ name: "Stockroom Orders", version: "1.0.0" });

export function OrdersTable() {
  const [page, setPage] = useState<OrderPage>();
  const [filters, setFilters] = useState<ReturnType<typeof orderFilters.parse>>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function showResult(result: ToolResult) {
    try {
      setPage(readResult(result, orderPage, "Could not read these orders. Request a new orders table."));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Orders are unavailable.");
    }
  }

  useEffect(() => {
    app.ontoolinput = ({ arguments: args }) => {
      setFilters(orderFilters.safeParse(args ?? {}).data);
      setPage(undefined);
      setError("");
    };
    app.ontoolresult = showResult;
    app.ontoolcancelled = () => setError("Order lookup cancelled.");
    connectWidget(app).catch(() => setError("Could not connect to the chat. Reopen the orders table."));
  }, []);

  async function nextPage() {
    if (!page?.nextCursor || !filters || pending) return;
    setPending(true);
    setError("");
    try {
      showResult(await app.callServerTool({
        name: "list_orders",
        arguments: { ...filters, cursor: page.nextCursor },
      }));
    } catch {
      setError("Could not load the next page. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="orders-title">
      <header>
        <h1 id="orders-title">Orders</h1>
        <span role="status">
          {page ? `${page.orders.length} on this page` : !error && "Loading orders…"}
        </span>
      </header>
      {error && <p role="alert">{error}</p>}
      {page && page.orders.length === 0 && <p>No orders match these filters.</p>}
      {page && page.orders.length > 0 && (
        <div className="table-scroll" role="region" aria-label="Orders, newest first" tabIndex={0}>
          <table aria-labelledby="orders-title">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Order ID</th>
                <th scope="col">Customer</th>
                <th scope="col">Total ({page.currency})</th>
              </tr>
            </thead>
            <tbody>
              {page.orders.map(order => (
                <tr key={order.orderId}>
                  <td><time dateTime={order.date}>{order.date}</time></td>
                  <th scope="row">{order.orderId}</th>
                  <td>{order.customer}</td>
                  <td>{formatTotal(order.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page?.nextCursor && (
        <footer>
          {filters ? (
            <button type="button" disabled={pending} onClick={nextPage}>
              {pending ? "Loading…" : "Next page"}
            </button>
          ) : <span>Ask for the next page in chat.</span>}
        </footer>
      )}
    </section>
  );
}

mount(<OrdersTable />);
