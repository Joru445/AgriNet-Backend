import { assertActiveSession, subscribeToSessionRevocation } from "../sessions/session.service.js";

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
  const fail = (code = "STREAM_ERROR") => writeEvent(res, "error", { code });
  const unsubscribe = attachSnapshotListener(send, fail);
  const heartbeat = setInterval(() => writeEvent(res, "ping", {}), 20_000);
  const revalidate = setInterval(async () => {
    try {
      await assertActiveSession(req.user.uid, req.deviceSession.id);
    } catch (error) {
      writeEvent(res, "session-revoked", { code: error.code || "SESSION_REVOKED" });
      close();
    }
  }, REVALIDATE_INTERVAL_MS);
  const unsubscribeRevocation = subscribeToSessionRevocation(
    req.user.uid,
    req.deviceSession.id,
    (code) => {
      writeEvent(res, "session-revoked", { code });
      close();
    },
  );

  function close() {
    clearInterval(heartbeat);
    clearInterval(revalidate);
    unsubscribeRevocation();
    unsubscribe?.();
    if (!res.writableEnded) res.end();
  }

  req.on("close", close);
  return close;
}
