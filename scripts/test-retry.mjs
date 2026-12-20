import assert from "node:assert/strict";
import http from "node:http";

process.env.MOTIONKU_NO_AUTOSTART = "1";

const {
  app,
  sleepWithAbort,
  isClientGone,
  isClientAbortError,
  runTextWithRetriesAndFallback,
} = await import("../server.ts");

async function main() {
  let abortResolve;
  let abortPromise = new Promise((resolve) => {
    abortResolve = resolve;
  });

  // (a) Endpoint: sleepWithAbort(300, res) after JSON body is read
  app.post("/api/ai/__test_sleep", async (req, res) => {
    const t0 = performance.now();
    const bodyRead = Boolean(req.body && req.body.ping === "ok");
    await sleepWithAbort(300, res);
    const elapsedMs = Math.round(performance.now() - t0);
    res.json({
      ok: true,
      bodyRead,
      reqDestroyedAfterBody: req.destroyed,
      clientGone: isClientGone(res),
      elapsedMs,
    });
  });

  // (b) Endpoint: abort mid-sleep via client AbortController
  app.post("/api/ai/__test_abort", async (_req, res) => {
    const t0 = performance.now();
    try {
      await sleepWithAbort(5000, res);
      abortResolve({
        aborted: false,
        elapsedMs: Math.round(performance.now() - t0),
        clientGone: isClientGone(res),
      });
      if (!isClientGone(res) && !res.writableEnded) {
        res.status(200).json({ ok: true });
      }
    } catch (err) {
      const elapsedMs = Math.round(performance.now() - t0);
      abortResolve({
        aborted: isClientAbortError(err),
        message: err instanceof Error ? err.message : String(err),
        elapsedMs,
        clientGone: isClientGone(res),
        writableEnded: res.writableEnded,
      });
    }
  });

  // (c) Endpoint: upstream fails 503 twice then succeeds (mocked, no Google call)
  app.post("/api/ai/__test_retry503", async (req, res) => {
    const t0 = performance.now();
    let attempts = 0;
    const mockCall = async () => {
      attempts += 1;
      if (attempts <= 2) {
        const err = new Error("Upstream temporarily unavailable");
        err.status = 503;
        throw err;
      }
      return {
        text: JSON.stringify({ ok: true, echo: req.body?.prompt || "" }),
        candidates: [{ finishReason: "STOP" }],
      };
    };

    try {
      const out = await runTextWithRetriesAndFallback({
        apiKey: "FAKE_TEST_KEY",
        requestedModel: "deepinfra-mock-model",
        prompt: String(req.body?.prompt || "test"),
        config: { responseMimeType: "application/json" },
        res,
        retryDelaysMs: [150, 200],
        mockCall,
      });
      const elapsedMs = Math.round(performance.now() - t0);
      if (isClientGone(res) || res.writableEnded) return;
      res.json({
        ok: true,
        attempts,
        elapsedMs,
        fallbackUsed: out.fallbackUsed,
        modelUsed: out.modelUsed,
        parsed: JSON.parse(out.response.text || "{}"),
      });
    } catch (err) {
      if (isClientAbortError(err) || isClientGone(res) || res.writableEnded) return;
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // --- Test (a) ---
    const tA = performance.now();
    const resA = await fetch(`${baseUrl}/api/ai/__test_sleep`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ping: "ok" }),
    });
    const jsonA = await resA.json();
    const totalA = Math.round(performance.now() - tA);
    assert.equal(resA.status, 200);
    assert.equal(jsonA.ok, true);
    assert.equal(jsonA.bodyRead, true);
    assert.equal(jsonA.clientGone, false);
    assert.ok(jsonA.elapsedMs >= 285, `Expected sleep >= 285ms, got ${jsonA.elapsedMs}ms`);
    console.log(
      `[PASS] (a) sleepWithAbort(300, res) setelah body JSON dibaca: status=${resA.status}, sleepElapsed=${jsonA.elapsedMs}ms, roundTrip=${totalA}ms, reqDestroyedAfterBody=${jsonA.reqDestroyedAfterBody}, clientGone=${jsonA.clientGone}`
    );

    // --- Test (b) ---
    abortPromise = new Promise((resolve) => {
      abortResolve = resolve;
    });
    const controller = new AbortController();
    const tB = performance.now();
    setTimeout(() => controller.abort(), 120);
    let clientSawAbort = false;
    try {
      await fetch(`${baseUrl}/api/ai/__test_abort`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancel: true }),
        signal: controller.signal,
      });
    } catch (err) {
      clientSawAbort = err?.name === "AbortError";
    }
    const serverAbortInfo = await abortPromise;
    const totalB = Math.round(performance.now() - tB);
    assert.equal(clientSawAbort, true, "Client fetch should reject with AbortError");
    assert.equal(serverAbortInfo.aborted, true, "Server sleepWithAbort should reject with ClientAbortedError");
    assert.equal(serverAbortInfo.clientGone, true, "isClientGone(res) should be true");
    assert.equal(serverAbortInfo.writableEnded, false, "res.writableEnded should be false");
    assert.ok(serverAbortInfo.elapsedMs < 1000, `Expected fast abort < 1000ms, got ${serverAbortInfo.elapsedMs}ms`);
    console.log(
      `[PASS] (b) AbortController klien membatalkan jeda 5000ms: aborted=${serverAbortInfo.aborted}, serverElapsed=${serverAbortInfo.elapsedMs}ms, clientElapsed=${totalB}ms, clientGone=${serverAbortInfo.clientGone}`
    );

    // --- Test (c) ---
    const tC = performance.now();
    const resC = await fetch(`${baseUrl}/api/ai/__test_retry503`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "simulasi-503" }),
    });
    const jsonC = await resC.json();
    const totalC = Math.round(performance.now() - tC);
    assert.equal(resC.status, 200);
    assert.equal(jsonC.ok, true);
    assert.equal(jsonC.attempts, 3, "Expected 2 failures (503) + 1 success = 3 attempts");
    assert.equal(jsonC.fallbackUsed, false);
    assert.equal(jsonC.parsed?.ok, true);
    assert.ok(jsonC.elapsedMs >= 320, `Expected 150ms+200ms delays (>= 320ms), got ${jsonC.elapsedMs}ms`);
    console.log(
      `[PASS] (c) Upstream 503 x2 lalu sukses (mocked): status=${resC.status}, attempts=${jsonC.attempts}, serverElapsed=${jsonC.elapsedMs}ms, roundTrip=${totalC}ms, parsed=${JSON.stringify(jsonC.parsed)}`
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error("[FAIL]", err);
  process.exit(1);
});
