import { App } from "@modelcontextprotocol/ext-apps";
import { useEffect, useRef, useState } from "react";
import {
  hasDuplicateProducts, orderDraft, orderInput, receipt,
  type OrderDraft, type OrderReceipt,
} from "../src/order-contract";
import { connectWidget, formatTotal, readResult, resultText } from "./host";
import { mount } from "./mount";
import "./order-form.css";

const app = new App({ name: "Stockroom Order Form", version: "1.0.0" });
const emptyLine = { productId: "", quantity: 1 };
const uncertain = "Could not confirm the order. Check your orders in chat before submitting again.";

function OrderEditor({ draft }: { draft: OrderDraft }) {
  const [lines, setLines] = useState(() =>
    (draft.items ?? [emptyLine]).map((item, index) => ({ ...item, key: index })),
  );
  const nextKey = useRef(lines.length);
  const form = useRef<HTMLFormElement>(null);
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<OrderReceipt>();

  async function submit() {
    // Sandboxed hosts can block native form submission before an onSubmit handler runs.
    if (locked.current || !form.current?.reportValidity()) return;
    const fields = new FormData(form.current);
    const input = orderInput.safeParse({
      customerId: fields.get("customerId"),
      items: lines.map(({ key }) => ({
        productId: fields.get(`product-${key}`),
        quantity: Number(fields.get(`quantity-${key}`)),
      })),
    });
    if (!input.success) {
      setError("Enter a customer ID and a product ID for each line. Quantities must be whole numbers from 1 to 1,000,000.");
      return;
    }
    if (hasDuplicateProducts(input.data.items)) {
      setError("Combine repeated products into one line per product.");
      return;
    }

    locked.current = true;
    setPending(true);
    setError("");
    try {
      // The host forwards this request to the signed-in server and returns its tool result.
      const result = await app.callServerTool({ name: "create_order", arguments: input.data });
      if (result.isError) {
        // Only a confirmed rollback is safe to retry. A lost response may hide a committed order.
        if (result._meta?.orderRejected === true) locked.current = false;
        setError(resultText(result) || uncertain);
        return;
      }
      setSaved(readResult(result, receipt, uncertain));
    } catch {
      setError(uncertain);
    } finally {
      setPending(false);
    }
  }

  if (saved) {
    return (
      <section role="status">
        <h1>Order created</h1>
        <dl>
          <dt>Order ID</dt><dd>{saved.orderId}</dd>
          <dt>Date</dt><dd>{saved.date}</dd>
          <dt>Lines</dt><dd>{saved.lineCount}</dd>
          <dt>Total</dt><dd>{formatTotal(saved.total)} {saved.currency}</dd>
        </dl>
      </section>
    );
  }

  return (
    <form ref={form} onSubmit={event => event.preventDefault()} aria-labelledby="form-title">
      <h1 id="form-title">New order</h1>
      <p>Catalog prices apply when you create the order.</p>
      <fieldset disabled={locked.current}>
        <label>
          Customer ID
          <input name="customerId" defaultValue={draft.customerId} required maxLength={128} />
        </label>
        {lines.map(({ key, productId, quantity }, index) => (
          <div className="line" key={key}>
            <label>
              Product ID {index + 1}
              <input name={`product-${key}`} defaultValue={productId} required maxLength={128} />
            </label>
            <label>
              Quantity
              <input name={`quantity-${key}`} aria-label={`Quantity for product ${index + 1}`}
                type="number" min={1} max={1_000_000} step={1} defaultValue={quantity} required />
            </label>
            <button type="button" aria-label={`Remove product ${index + 1}`} disabled={lines.length === 1}
              onClick={() => setLines(lines.filter(line => line.key !== key))}>Remove</button>
          </div>
        ))}
        <footer>
          <button type="button" disabled={lines.length >= 50}
            onClick={() => setLines([...lines, { ...emptyLine, key: nextKey.current++ }])}>Add product</button>
          <button type="button" className="create-order" onClick={submit}>
            {pending ? "Creating…" : "Create order"}
          </button>
        </footer>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function OrderForm() {
  const [draft, setDraft] = useState<OrderDraft>();
  const [error, setError] = useState("");

  useEffect(() => {
    app.ontoolresult = result => {
      if (result.isError) {
        setError(resultText(result) || "Could not open the order form.");
        return;
      }
      const parsed = orderDraft.safeParse(result.structuredContent ?? {});
      if (parsed.success) setDraft(parsed.data);
      else setError("Could not read the draft. Request a new order form.");
    };
    app.ontoolcancelled = () => setError("Order form cancelled.");
    connectWidget(app).catch(() => setError("Could not connect to the chat. Reopen the order form."));
  }, []);

  if (error) return <p role="alert">{error}</p>;
  return draft ? <OrderEditor draft={draft} /> : <p role="status">Opening order form…</p>;
}

mount(<OrderForm />);
