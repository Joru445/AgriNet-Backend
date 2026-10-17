import { assertActiveSession, subscribeToSessionRevocation } from "../sessions/session.service.js";
import { env } from "../../config/env.js";

const REVALIDATE_INTERVAL_MS = 30_000;

function writeEvent(res, event, payload) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

/**
 * Open an authenticated fetch-SSE stream. Auth and the device session are
 * checked before this is called; the session is rechecked every 30 seconds so
 * a revoked browser loses private live updates without relying on Firestore
 * rules to understand a client-provided session ID.
 */
export function openRealtimeStream(req, res, attachSnapshotListener) {
  res.status(200);
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const send = (data) => writeEvent(res, "snapshot", data);
  let closed = false;
  let heartbeat = null;
  let revalidate = null;
  let unsubscribeRevocation = () => {};
  const sanitize = (error) => ({
    code: error?.code || error?.name || "UNKNOWN",
    message: typeof error?.message === "string" ? error.message : "Unknown stream failure",
  });
  const fail = (code = "STREAM_ERROR", cause = null) => {
    const detail = sanitize(cause);
    console.error("Realtime stream failure", {
      endpoint: req.originalUrl?.split("?")[0],
      stream: req.path,
      role: req.user?.role || null,
      scope: req.query?.scope || null,
      phase: "listener",
      code,
      message: detail.message,
      ...(env.nodeEnv !== "production" ? { stack: cause?.stack } : {}),
    });
    if (res.writableEnded || closed) return;
    writeEvent(res, "error", {
      code,
      message: "Inquiry updates are temporarily unavailable.",
      retryable: !["SESSION_REVOKED", "SESSION_NOT_FOUND", "SESSION_BINDING_MISMATCH"].includes(code),
    });
    close();
  };
  let unsubscribe;
  try {
    unsubscribe = attachSnapshotListener(send, fail);
  } catch (error) {
    fail("STREAM_ERROR", error);
  }
  if (closed) return () => {};
  heartbeat = setInterval(() => writeEvent(res, "ping", {}), 20_000);
  revalidate = setInterval(async () => {
    try {
      await assertActiveSession(req.user.uid, req.deviceSession.id);
    } catch (error) {
      writeEvent(res, "session-revoked", { code: error.code || "SESSION_REVOKED" });
      close();
    }
  }, REVALIDATE_INTERVAL_MS);
  unsubscribeRevocation = subscribeToSessionRevocation(
    req.user.uid,
    req.deviceSession.id,
    (code) => {
      writeEvent(res, "session-revoked", { code });
      close();
    },
  );

  function close() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    clearInterval(revalidate);
    unsubscribeRevocation();
    unsubscribe?.();
    if (!res.writableEnded) res.end();
  }

  req.on("close", close);
  return close;
}
