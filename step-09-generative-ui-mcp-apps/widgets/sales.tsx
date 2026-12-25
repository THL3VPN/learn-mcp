import { App } from "@modelcontextprotocol/ext-apps";
import { useEffect, useState } from "react";
import { summary, type SalesSummary } from "../src/order-contract";
import { connectWidget, formatTotal, readResult } from "./host";
import { mount } from "./mount";
import "./sales.css";

const app = new App({ name: "Stockroom Sales", version: "1.0.0" });

export function SalesChart() {
  const [data, setData] = useState<SalesSummary>();
  const [error, setError] = useState("");

  useEffect(() => {
    app.ontoolresult = result => {
      try {
        setData(readResult(result, summary, "Could not read this sales summary. Request a new chart."));
        setError("");
      } catch (cause) {
        setData(undefined);
        setError(cause instanceof Error ? cause.message : "Sales summary unavailable.");
      }
    };
    app.ontoolcancelled = () => setError("Sales lookup cancelled.");
    connectWidget(app).catch(() => setError("Could not connect to the chat. Reopen the sales chart."));
  }, []);

  // Use numeric values only for bar lengths. Keep the displayed amounts exact.
  const maximum = Math.max(0, ...(data?.rows.map(row => Number(row.revenue)) ?? []));
  return (
    <section aria-labelledby="sales-title">
      <header>
        <h1 id="sales-title">{data ? `Sales by ${data.groupBy}` : "Sales summary"}</h1>
        {data && <span>Revenue · {data.currency}</span>}
      </header>
      {error && <p role="alert">{error}</p>}
      {!error && !data && <p role="status">Loading sales…</p>}
      {data?.rows.length === 0 && <p>No sales to show.</p>}
      {data && data.rows.length > 0 && (
        <ul className="chart" aria-label={`Revenue in ${data.currency}`}>
          {data.rows.map(row => (
            <li key={row.key}>
              <div className="chart-label">
                <strong>{row.label}</strong>
                <span>{formatTotal(row.revenue)}</span>
              </div>
              <div className="track" aria-hidden="true">
                <div className="bar" style={{ width: `${maximum ? Number(row.revenue) / maximum * 100 : 0}%` }} />
              </div>
              <small>{row.orders} {row.orders === 1 ? "order" : "orders"} · {row.units} {row.units === 1 ? "unit" : "units"}</small>
            </li>
          ))}
        </ul>
      )}
      {data?.truncated && (
        <p className="partial">
          Showing {data.rows.length} {data.groupBy === "month" ? "most recent months" : `highest-revenue ${data.groupBy}s`}. More results are available.
        </p>
      )}
    </section>
  );
}

mount(<SalesChart />);
