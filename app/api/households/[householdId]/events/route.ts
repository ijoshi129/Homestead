import { NextRequest } from "next/server";
import { requireRequestUser } from "@/lib/auth";
import { requireFinancialAccess } from "@/lib/access";
import { jsonError } from "@/lib/http";
import { subscribeHousehold } from "@/lib/events";

// Live updates: one long-lived SSE stream per open client. The stream carries
// no data — just "changed" pings that tell the client to refetch. Heartbeat
// comments every 25s keep the Cloudflare tunnel and browsers from timing out.
export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  try {
    const user = await requireRequestUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);

    const encoder = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        const send = (text: string) => {
          if (closed) return;
          try { controller.enqueue(encoder.encode(text)); } catch { closed = true; }
        };
        send("retry: 3000\n\n");
        const unsubscribe = subscribeHousehold(householdId, () => send("data: changed\n\n"));
        const heartbeat = setInterval(() => send(": ping\n\n"), 25_000);
        cleanup = () => {
          if (closed) { clearInterval(heartbeat); unsubscribe(); return; }
          closed = true;
          clearInterval(heartbeat);
          unsubscribe();
          try { controller.close(); } catch { /* already gone */ }
        };
        request.signal.addEventListener("abort", cleanup);
      },
      cancel() { cleanup(); },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
