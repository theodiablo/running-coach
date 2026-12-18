// share-card-publish: the signed-in side of Level B (docs/share-link.md). `publish` stores a validated card and
// mints its token, an `image/png` POST stores the card's 30-day preview, `remove*` tombstones. The service role
// writes; the caller is identified by their JWT, and every row is filtered by that user.

import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import {
  CORS_HEADERS, MAX_BODY_BYTES, MAX_PNG_BYTES, cardHash, checkPng, embedded, imageDecision, imageExpiry, isCardToken, isStaleImage,
  mintCardToken, parsePublishRequest, publishLimit, readCappedBytes, sha256Hex, toByteaHex, validatePublicCard,
} from "../_shared/shareCard.mjs";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

// A database error, incl. deploying before the migration: never a false `limit`.
class Unavailable extends Error {}
const must = <T>(r: { data: T; error: { code?: string; message?: string } | null }): T => {
  if (r.error) throw new Unavailable(`${r.error.code ?? ""} ${r.error.message ?? ""}`);
  return r.data;
};

type Admin = ReturnType<typeof makeAdmin>;
const makeAdmin = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

async function switchOn(admin: Admin): Promise<boolean> {
  const row = must(await admin.from("app_config").select("share_links").eq("id", 1).maybeSingle());
  return row?.share_links === true;
}

async function publish(admin: Admin, userId: string, runId: string, raw: unknown) {
  if (!(await switchOn(admin))) return json({ status: "off" });
  const v = validatePublicCard(raw);
  if (!v.ok) {
    console.log("share-card-publish: invalid card", v.reason);
    return json({ status: "invalid" });
  }
  const card = v.card;
  const hash = await cardHash(card);
  const now = Date.now();

  // An identical live card of the same run with a live image answers its token.
  const same = must(await admin.from("share_cards")
    .select("token, revoked_at, image_expires_at, share_card_images(sha256)")
    .eq("user_id", userId).eq("run_id", runId).eq("card_hash", hash).is("revoked_at", null));
  for (const r of same ?? []) {
    if (embedded(r.share_card_images) && Date.parse(r.image_expires_at ?? "") > now) return json({ status: "ok", token: r.token });
  }

  const since = new Date(now - 24 * 3600 * 1000).toISOString();
  const created = (await admin.from("share_cards").select("token", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", since));
  if (created.error) throw new Unavailable(created.error.code);
  const liveRes = await admin.from("share_cards").select("token", { count: "exact", head: true }).eq("user_id", userId).is("revoked_at", null);
  if (liveRes.error) throw new Unavailable(liveRes.error.code);
  const which = publishLimit({ created: created.count ?? 0, live: liveRes.count ?? 0 });
  if (which) return json({ status: "limit", which });

  for (let attempt = 0; attempt < 3; attempt++) {
    const token = mintCardToken(crypto.getRandomValues(new Uint8Array(16)));
    const { error } = await admin.from("share_cards").insert({ token, user_id: userId, run_id: runId, style: card.style, card, card_hash: hash });
    if (!error) {
      const pending = tidy(admin);
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(pending);
      return json({ status: "ok", token });
    }
    if (error.code !== "23505") throw new Unavailable(error.code);
  }
  throw new Unavailable("token collision");
}

// The opportunistic purge, after the answer; an image row far past expiry means the cron job is not running.
async function tidy(admin: Admin) {
  try {
    const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data, error } = await admin.from("share_cards").select("image_expires_at, share_card_images!inner(token)").lt("image_expires_at", cutoff).limit(1);
    if (error) throw error;
    if (data?.length && isStaleImage(data[0].image_expires_at, Date.now())) console.log("share_card_images_stale");
    const { error: purgeErr } = await admin.rpc("purge_share_card_images");
    if (purgeErr) throw purgeErr;
  } catch (e) {
    console.error("share-card-publish: purge failed", e);
  }
}

async function image(admin: Admin, userId: string, req: Request) {
  const token = req.headers.get("x-card-token");
  if (!isCardToken(token)) return json({ status: "invalid" });
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_PNG_BYTES) return json({ status: "invalid" }, 413);
  const bytes = await readCappedBytes(req.body, MAX_PNG_BYTES);
  if (bytes === null) return json({ status: "invalid" }, 413);
  if (!checkPng(bytes).ok) return json({ status: "invalid" });
  if (!(await switchOn(admin))) return json({ status: "off" });

  const sha256 = await sha256Hex(bytes);
  const found = must(await admin.from("share_cards").select("created_at, image_expires_at, share_card_images(sha256)")
    .eq("token", token).eq("user_id", userId).is("revoked_at", null).maybeSingle());
  const now = Date.now();
  const since = new Date(now - 24 * 3600 * 1000).toISOString();
  const today = await admin.from("share_card_images").select("token", { count: "exact", head: true }).gte("uploaded_at", since);
  if (today.error) throw new Unavailable(today.error.code);
  const decision = imageDecision({
    row: found ? { created_at: found.created_at, image_expires_at: found.image_expires_at, sha256: embedded(found.share_card_images)?.sha256 ?? null } : null,
    sha256, now, globalToday: today.count ?? 0,
  });
  if (decision === "ok") return json({ status: "ok" });
  if (decision === "global") return json({ status: "limit", which: "global" });
  if (decision !== "upload") return json({ status: "invalid" });

  const { error } = await admin.from("share_card_images").insert({ token, png: toByteaHex(bytes), sha256 });
  if (error) {
    if (error.code === "23505") return json({ status: "invalid" });
    throw new Unavailable(error.code);
  }
  const { data: live, error: updErr } = await admin.from("share_cards").update({ image_expires_at: imageExpiry(now) })
    .eq("token", token).is("revoked_at", null).select("token");
  // Revoked between the read and now (its trigger already ran): drop the orphan image.
  if (updErr || !live?.length) {
    await admin.from("share_card_images").delete().eq("token", token);
    if (updErr) throw new Unavailable(updErr.code);
    return json({ status: "invalid" });
  }
  return json({ status: "ok" });
}

async function remove(admin: Admin, userId: string, scope: { token?: string; runId?: string }) {
  let q = admin.from("share_cards").update({ revoked_at: new Date().toISOString() }).eq("user_id", userId).is("revoked_at", null);
  if (scope.token) q = q.eq("token", scope.token);
  if (scope.runId) q = q.eq("run_id", scope.runId);
  const { error } = await q;
  if (error) throw new Unavailable(error.code);
  return json({ status: "ok" });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "unauthorized" }, 401);
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: auth } = await userClient.auth.getUser();
    const user = auth?.user;
    if (!user) return json({ error: "unauthorized" }, 401);
    const admin = makeAdmin();

    if ((req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() === "image/png") return await image(admin, user.id, req);

    const bytes = await readCappedBytes(req.body, MAX_BODY_BYTES);
    const body = bytes === null ? null : parsePublishRequest(new TextDecoder().decode(bytes));
    if (!body) return json({ status: "invalid" }, 400);
    switch (body.action) {
      case "publish": return await publish(admin, user.id, body.runId, body.card);
      case "remove": return await remove(admin, user.id, { token: body.token });
      case "remove_run": return await remove(admin, user.id, { runId: body.runId });
      default: return await remove(admin, user.id, {});
    }
  } catch (err) {
    console.error("share-card-publish error", err);
    return json({ status: "unavailable" }, 503);
  }
});
