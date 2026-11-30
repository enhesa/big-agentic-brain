import { auditRequest } from "@/lib/request-audit";
import { audit } from "@/lib/audit";
import { getDb } from "@/lib/db";
import { getViewer, notifyJson } from "@/lib/notify-auth";
import { acknowledgeDeviceNotices } from "@/lib/devices";
import { forbiddenResponse, redirectTo, sameOrigin } from "@/lib/feedback-web";
import { readFields, wantsJson } from "@/lib/me-web";
import { checkUiRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /me/devices/seen: the "These are mine" button. The signed-in viewer says the devices that
 * were newly connected as them are their own, so their sessions stop mentioning them
 * (app/api/hook/route.ts newDeviceNudgeFor). One field, upTo: the newest notice id the page showed.
 * Only the viewer's own notices up to that id are closed, so a device connected after the page was
 * drawn stays news. A missing or bad upTo closes nothing.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return forbiddenResponse();
  const json = wantsJson(request);
  const viewer = await getViewer();
  if (!viewer) return json ? notifyJson({ error: "Sign in through the BAB web UI" }, 401) : redirectTo(request, "/me/devices");

  if (!checkUiRateLimit(viewer.ownerId)) return notifyJson({ error: "Too many requests; wait a minute" }, 429);

  const upTo = (await readFields(request)).upTo ?? "";
  const seen = /^[1-9][0-9]{0,14}$/.test(upTo) ? acknowledgeDeviceNotices(viewer.ownerId, Number(upTo)) : 0;
  if (seen > 0) audit(getDb(), viewer.actor, "device-notices-seen", "device", viewer.ownerId, "ui", { details: { count: seen } });
  await auditRequest({ actor: viewer.actor, method: "POST", path: "/me/devices/seen", via: "ui" });
  return json ? notifyJson({ ok: true, seen }) : redirectTo(request, "/me/devices");
}
