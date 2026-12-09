"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTurnstile } from "./use-turnstile";

type Props = {
  paymentBatchId: string;
  amountCents: number;
  onApproved: () => Promise<void> | void;
};

type Status = "loading" | "mounted" | "ready" | "charging" | "declined" | "error";

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const segment = jwt.split(".")[1] ?? "";
  const base64 = segment.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return JSON.parse(atob(padded)) as Record<string, unknown>;
}

// Module-level so every caller — including React's dev-mode double-mount — awaits the
// one real load/error event instead of seeing a script tag mid-flight and assuming it's ready.
const scriptLoadPromises = new Map<string, Promise<void>>();

function loadScript(src: string, integrity: string | undefined): Promise<void> {
  const cached = scriptLoadPromises.get(src);
  if (cached) return cached;
  const promise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("No se pudo cargar el formulario de pago seguro.")));
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    if (integrity) { script.integrity = integrity; script.crossOrigin = "anonymous"; }
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("No se pudo cargar el formulario de pago seguro."));
    document.head.appendChild(script);
  });
  scriptLoadPromises.set(src, promise);
  return promise;
}

/** Renders Cybersource Unified Checkout — card entry and 3D Secure stay inside Cybersource's hosted widget. */
export function CardPaymentForm({ paymentBatchId, amountCents, onApproved }: Props) {
  const [status, setStatus] = useState<Status>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const mountRef = useRef<HTMLDivElement>(null);
  const mountId = useId();
  const turnstileId = useId();
  const { siteKey: turnstileSiteKey, token: turnstileToken } = useTurnstile(turnstileId, "card_payment");
  const turnstileTokenRef = useRef<string | null>(null);
  useEffect(() => { turnstileTokenRef.current = turnstileToken; }, [turnstileToken]);

  useEffect(() => {
    let cancelled = false;

    async function start() {
      setStatus("loading");
      setErrorMessage(null);
      try {
        const contextResponse = await fetch(`/api/demo/payment-batches/${paymentBatchId}/capture-context`, { method: "POST" });
        if (!contextResponse.ok) throw new Error("No se pudo iniciar el pago. Intenta de nuevo.");
        const { captureContext } = await contextResponse.json() as { captureContext: string };
        const claims = decodeJwtPayload(captureContext);
        const context = (claims.ctx as Array<{ data?: { clientLibrary?: string; clientLibraryIntegrity?: string } }> | undefined)?.[0]?.data;
        if (!context?.clientLibrary) throw new Error("Respuesta de pago inválida.");
        await loadScript(context.clientLibrary, context.clientLibraryIntegrity);
        if (cancelled || !mountRef.current) return;
        const vas = (window as unknown as { VAS?: { UnifiedCheckout: (jwt: string) => Promise<unknown> } }).VAS;
        if (!vas) throw new Error("No se pudo cargar el formulario de pago seguro.");
        type UnifiedCheckoutClient = { createCheckout: (options: { autoProcessing: boolean }) => Promise<{ mount: (selector: string) => Promise<string> }> };
        const client = await vas.UnifiedCheckout(captureContext) as UnifiedCheckoutClient;
        const checkout = await client.createCheckout({ autoProcessing: false });
        mountRef.current.innerHTML = "";
        // mount() doesn't resolve until the shopper finishes — flip the status as soon as we've
        // asked it to render, so "Cargando…" doesn't sit on top of the now-visible, usable widget.
        const mountPromise = checkout.mount(`#${CSS.escape(mountId)}`);
        if (!cancelled) setStatus("mounted");
        const transientToken = await mountPromise;
        if (cancelled) return;
        setStatus("charging");
        const chargeResponse = await fetch(`/api/demo/payment-batches/${paymentBatchId}/charge`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ transientTokenJwt: transientToken, turnstileToken: turnstileTokenRef.current }),
        });
        if (cancelled) return;
        if (chargeResponse.ok) {
          setStatus("ready");
          await onApproved();
          return;
        }
        setStatus("declined");
        const payload = await chargeResponse.json().catch(() => null) as { error?: string } | null;
        setErrorMessage(payload?.error ?? "Tu tarjeta fue rechazada.");
      } catch (error) {
        if (!cancelled) {
          setStatus("error");
          setErrorMessage(error instanceof Error ? error.message : "No se pudo procesar el pago.");
        }
      }
    }

    void start();
    return () => { cancelled = true; };
  }, [paymentBatchId, onApproved, retryKey, mountId]);

  return (
    <div className="card-payment-form">
      <p className="card-payment-amount">Total a cobrar: <strong>{(amountCents / 100).toLocaleString("es-HN", { style: "currency", currency: "HNL" })}</strong></p>
      <div ref={mountRef} id={mountId} className="card-payment-mount" />
      {turnstileSiteKey && <div id={turnstileId} className="turnstile-widget" />}
      {status === "loading" && <p className="card-payment-status">Cargando formulario de pago seguro…</p>}
      {status === "charging" && <p className="card-payment-status">Procesando tu pago…</p>}
      {(status === "declined" || status === "error") && (
        <div className="card-payment-error" role="alert">
          <p>{errorMessage}</p>
          <button type="button" onClick={() => setRetryKey((key) => key + 1)}>Reintentar</button>
        </div>
      )}
    </div>
  );
}
