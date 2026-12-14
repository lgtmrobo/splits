import { RUN_TYPE, RUN_TYPES, TRI_TYPES } from "@/lib/activities/sports";
import { historyFromMs } from "@/lib/auth/history";
import { stravaFetch } from "@/lib/strava/client";
import { createServiceRoleSupabase } from "@/lib/supabase/server";
import { gearShares, groupSegmentsByActivity } from "@/lib/gear/segments";
import type { ActivityGearSegment } from "@/lib/types";
import type {
  StravaGear,
  StravaStream,
  StravaStreamKey,
  StravaSummaryActivity,
} from "@/lib/strava/types";

/**
 * Activity types we ingest for this athlete: runs, plus swims and rides
 * once they have a triathlon race on their calendar.
 */
async function allowedTypes(athleteId: string): Promise<Set<string>> {
  const { data, error } = await createServiceRoleSupabase()
    .from("races")
    .select("id")
    .eq("athlete_id", athleteId)
    .in("race_type", ["ironman_70_3", "ironman"])
    .limit(1);
  if (error) {
    // e.g. migration 00015 not applied yet: keep syncing runs as before.
    console.error("[sync] race type lookup failed; syncing runs only", error);
    return new Set(RUN_TYPES);
  }
  return new Set(data?.length ? TRI_TYPES : RUN_TYPES);
}

/**
 * Map a Strava summary activity to our DB row shape.
 */
function mapActivity(a: StravaSummaryActivity, athleteId: string) {
  return {
    id: a.id,
    athlete_id: athleteId,
    type: a.type,
    sport_type: a.sport_type,
    name: a.name,
    start_date: a.start_date,
    start_date_local: a.start_date_local,
    timezone: a.timezone,
    distance_m: a.distance,
    moving_time_s: a.moving_time,
    elapsed_time_s: a.elapsed_time,
    total_elevation_gain_m: a.total_elevation_gain,
    average_speed_ms: a.average_speed,
    max_speed_ms: a.max_speed,
    average_heartrate: a.average_heartrate ?? null,
    max_heartrate: a.max_heartrate ?? null,
    has_heartrate: a.has_heartrate,
    average_cadence: a.average_cadence ?? null,
    average_watts: a.average_watts ?? null,
    weighted_average_watts: a.weighted_average_watts ?? null,
    max_watts: a.max_watts ?? null,
    kilojoules: a.kilojoules ?? null,
    device_watts: a.device_watts ?? null,
    calories: a.calories ?? null,
    suffer_score: a.suffer_score ?? null,
    gear_id: a.gear_id,
    map_id: a.map?.id ?? null,
    summary_polyline: a.map?.summary_polyline || a.map?.polyline || null,
    trainer: a.trainer,
    commute: a.commute,
    manual: a.manual,
    raw_jsonb: a,
    // List payloads omit best_efforts; leave the column alone rather than
    // wiping what an earlier detail fetch stored.
    ...(Array.isArray(a.best_efforts) ? { best_efforts: a.best_efforts } : {}),
    synced_at: new Date().toISOString(),
  };
}

/**
 * Backfill: paginate /athlete/activities back `years` years.
 * Do NOT fetch streams during backfill — too expensive. Streams are
 * fetched lazily when the user opens an activity detail page.
 */
export async function backfillActivities(athleteId: string, years = 2) {
  const supabase = createServiceRoleSupabase();
  const windowStartMs = Date.now() - years * 365 * 24 * 60 * 60 * 1000;
  const fromMs = await historyFromMs(athleteId);
  const after = Math.floor(Math.max(windowStartMs, fromMs ?? 0) / 1000);
  const allowed = await allowedTypes(athleteId);
  const perPage = 200;
  let page = 1;
  let totalInserted = 0;

  for (;;) {
    const batch = await stravaFetch<StravaSummaryActivity[]>(
      athleteId,
      `/athlete/activities?after=${after}&per_page=${perPage}&page=${page}`,
    );
    if (batch.length === 0) break;

    const rows = batch
      .filter((a) => allowed.has(a.type))
      .map((a) => mapActivity(a, athleteId));
    if (rows.length > 0) {
      const { error } = await supabase.from("activities").upsert(rows, {
        onConflict: "id",
        ignoreDuplicates: false,
      });
      if (error) throw error;
      totalInserted += rows.length;
    }

    if (batch.length < perPage) break;
    page += 1;
  }
  return { inserted: totalInserted };
}

/**
 * Fill in what only Strava's detail endpoint returns, for recent activities
 * still missing it:
 *   - `summary_polyline` — the list endpoint returns it empty
 *   - `best_efforts`     — powers Peak Performances / threshold estimates
 * One detail call covers both. Scoped by `limit` so it's cheap enough to run
 * after every sync; repeated runs walk further back until everything is
 * filled.
 */
export async function backfillDetails(athleteId: string, limit = 50) {
  const supabase = createServiceRoleSupabase();
  const { data: needs, error } = await supabase
    .from("activities")
    .select("id, summary_polyline, trainer, manual")
    .eq("athlete_id", athleteId)
    .eq("manual", false)
    .or("best_efforts.is.null,and(trainer.eq.false,or(summary_polyline.is.null,summary_polyline.eq.))")
    .order("start_date", { ascending: false })
    .limit(limit);
  if (error) throw error;

  let updated = 0;
  let skipped = 0;
  let rateLimited = false;
  for (const a of needs ?? []) {
    try {
      const detail = await stravaFetch<StravaSummaryActivity>(
        athleteId,
        `/activities/${a.id}`,
      );
      const poly = detail.map?.polyline || detail.map?.summary_polyline || null;
      const patch = {
        // [] marks "fetched, none" so we don't refetch treadmill runs forever.
        best_efforts: Array.isArray(detail.best_efforts) ? detail.best_efforts : [],
        ...(poly && !a.summary_polyline
          ? { summary_polyline: poly, map_id: detail.map?.id ?? null }
          : {}),
      };
      const { error: upErr } = await supabase
        .from("activities")
        .update(patch)
        .eq("id", a.id);
      if (upErr) throw upErr;
      updated++;
    } catch (e) {
      if (String(e).includes("strava_rate_limited")) {
        rateLimited = true;
        break;
      }
      console.error(`[backfillDetails] activity ${a.id} failed:`, e);
      skipped++;
    }
    // Stay well under Strava's 200 req / 15 min short-term limit.
    await new Promise((r) => setTimeout(r, 250));
  }
  return { updated, skipped, remaining: (needs?.length ?? 0) - updated - skipped, rateLimited };
}

/**
 * Fetch a single activity (for webhook create/update events).
 */
export async function upsertActivity(athleteId: string, activityId: number) {
  const supabase = createServiceRoleSupabase();
  const a = await stravaFetch<StravaSummaryActivity>(
    athleteId,
    `/activities/${activityId}`,
  );
  if (!(await allowedTypes(athleteId)).has(a.type)) return { skipped: true as const };
  // Invited athletes only get activities from when they connected.
  const fromMs = await historyFromMs(athleteId);
  if (fromMs !== null && new Date(a.start_date).getTime() < fromMs) {
    return { skipped: true as const };
  }
  const row = mapActivity(a, athleteId);
  const { error } = await supabase.from("activities").upsert(row, {
    onConflict: "id",
  });
  if (error) throw error;
  return { skipped: false as const, row };
}

/**
 * Delete an activity (webhook delete event).
 */
export async function deleteActivity(activityId: number) {
  const supabase = createServiceRoleSupabase();
  const { error } = await supabase
    .from("activities")
    .delete()
    .eq("id", activityId);
  if (error) throw error;
}

/**
 * Lazy-fetch streams for an activity. Stores in `activity_streams` so we
 * only pay for it once.
 */
export async function fetchActivityStreams(
  athleteId: string,
  activityId: number,
) {
  const supabase = createServiceRoleSupabase();
  const keys: StravaStreamKey[] = [
    "time",
    "heartrate",
    "latlng",
    "altitude",
    "velocity_smooth",
    "cadence",
    "distance",
    "grade_smooth",
  ];
  const raw = await stravaFetch<unknown>(
    athleteId,
    `/activities/${activityId}/streams?keys=${keys.join(",")}&key_by_type=true`,
  );

  const byType = new Map<string, { data: unknown }>();
  if (Array.isArray(raw)) {
    for (const s of raw as StravaStream[]) byType.set(s.type, { data: s.data });
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(
      raw as Record<string, { data: unknown }>,
    )) {
      byType.set(k, v);
    }
  }

  const row = {
    activity_id: activityId,
    time_data: (byType.get("time")?.data as number[]) ?? null,
    heartrate_data: (byType.get("heartrate")?.data as number[]) ?? null,
    latlng_data: (byType.get("latlng")?.data as [number, number][]) ?? null,
    altitude_data: (byType.get("altitude")?.data as number[]) ?? null,
    velocity_smooth_data:
      (byType.get("velocity_smooth")?.data as number[]) ?? null,
    cadence_data: (byType.get("cadence")?.data as number[]) ?? null,
    distance_data: (byType.get("distance")?.data as number[]) ?? null,
    grade_smooth_data: (byType.get("grade_smooth")?.data as number[]) ?? null,
    fetched_at: new Date().toISOString(),
  };

  const { error } = await supabase.from("activity_streams").upsert(row, {
    onConflict: "activity_id",
  });
  if (error) throw error;
  return row;
}

/**
 * Meters logged per gear id, summed from our own activities table.
 *
 * Shoe totals come from here rather than Strava's /gear/{id} `distance`,
 * which lags: right after a run is uploaded (or moved to another shoe) it
 * still reports the old total for a while, so a sync that runs immediately
 * would save a stale number until the next nightly cron.
 */
async function sumDistanceByGear(
  supabase: ReturnType<typeof createServiceRoleSupabase>,
  athleteId: string,
): Promise<Map<string, number>> {
  // Split runs (activity_gear_segments) credit each shoe its own segment
  // instead of the whole run to gear_id — gearShares() handles both.
  const [{ data, error }, { data: segRows, error: segErr }] = await Promise.all([
    supabase
      .from("activities")
      .select("id, gear_id, distance_m, moving_time_s")
      .eq("athlete_id", athleteId)
      .eq("type", RUN_TYPE),
    supabase
      .from("activity_gear_segments")
      .select("activity_id, seq, gear_id, distance_m, moving_time_s")
      .eq("athlete_id", athleteId),
  ]);
  if (error) throw error;
  if (segErr) throw segErr;
  const segmentsByActivity = groupSegmentsByActivity(
    (segRows ?? []) as ActivityGearSegment[],
  );
  const sums = new Map<string, number>();
  for (const r of data ?? []) {
    const shares = gearShares({
      gear_id: r.gear_id as string | null,
      distance_m: Number(r.distance_m ?? 0),
      moving_time_s: Number(r.moving_time_s ?? 0),
      gear_segments: segmentsByActivity.get(Number(r.id)),
    });
    for (const share of shares)
      sums.set(share.gear_id, (sums.get(share.gear_id) ?? 0) + share.distance_m);
  }
  return sums;
}

/**
 * Recompute distance_m (= baseline_m + logged activity meters) for every
 * shoe the athlete owns. Cheap (two queries, no Strava calls), so the
 * webhook runs it after each activity create/update/delete — that keeps
 * totals right when a run lands or gets reassigned to a different shoe.
 */
export async function recomputeGearTotals(athleteId: string) {
  const supabase = createServiceRoleSupabase();
  const [{ data: gear, error }, sums] = await Promise.all([
    supabase
      .from("gear")
      .select("id, baseline_m, distance_m")
      .eq("athlete_id", athleteId),
    sumDistanceByGear(supabase, athleteId),
  ]);
  if (error) throw error;
  for (const g of gear ?? []) {
    const next = Number(g.baseline_m ?? 0) + (sums.get(g.id) ?? 0);
    if (Math.round(next) === Math.round(Number(g.distance_m ?? 0))) continue;
    const { error: upErr } = await supabase
      .from("gear")
      .update({ distance_m: next })
      .eq("id", g.id);
    if (upErr) throw upErr;
  }
}

/**
 * Sync gear (shoes) for the athlete. Strava returns gear refs on activities
 * but full details come from /gear/{id}.
 *
 * If a Strava gear matches a locally-added shoe by name+brand+model, we
 * merge: keep the local row's `cap_m`-equivalent metadata (currently only
 * `nickname` exists on the schema), prefer the higher distance, re-link
 * activities to the Strava id, and delete the local row.
 */
export async function syncGear(athleteId: string) {
  const supabase = createServiceRoleSupabase();
  const { data: existing } = await supabase
    .from("activities")
    .select("gear_id")
    .eq("athlete_id", athleteId)
    // Shoes only — a triathlete's rides carry their bike's gear id.
    .eq("type", RUN_TYPE)
    .not("gear_id", "is", null);

  const ids = new Set<string>();
  for (const r of existing ?? []) if (r.gear_id) ids.add(r.gear_id as string);

  // Also refresh every Strava-backed gear id already in our table, not just
  // ones referenced by recently-synced activities — otherwise a shoe's total
  // goes stale the moment it drops out of the athlete's active rotation
  // (e.g. its last activity gets reassigned to a different shoe).
  const { data: knownGear, error: knownErr } = await supabase
    .from("gear")
    .select(
      "id, baseline_m, name, brand_name, model_name, description, retired, primary_shoe, strava_snapshot",
    )
    .eq("athlete_id", athleteId)
    .not("id", "like", "local_%");
  // Without these rows every shoe would be treated as new and Strava's
  // values would overwrite edits made in Splits, so don't carry on.
  if (knownErr) throw new Error(`[gear] load failed: ${knownErr.message}`);
  const baselineById = new Map<string, number>();
  type KnownGear = NonNullable<typeof knownGear>[number];
  const knownById = new Map<string, KnownGear>();
  for (const g of knownGear ?? []) {
    ids.add(g.id);
    baselineById.set(g.id, Number(g.baseline_m ?? 0));
    knownById.set(g.id, g);
  }

  // Pull all locally-added shoes once for merge-by-name matching.
  const { data: localShoes } = await supabase
    .from("gear")
    .select(
      "id, name, brand_name, model_name, description, distance_m, baseline_m, nickname, primary_shoe, retired",
    )
    .eq("athlete_id", athleteId)
    .like("id", "local_%");

  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const matchKey = (g: {
    name?: string | null;
    brand_name?: string | null;
    model_name?: string | null;
  }) => `${norm(g.name)}|${norm(g.brand_name)}|${norm(g.model_name)}`;
  type LocalShoe = NonNullable<typeof localShoes>[number];
  const localByKey = new Map<string, LocalShoe>();
  for (const l of localShoes ?? []) localByKey.set(matchKey(l), l);

  const loggedByGear = await sumDistanceByGear(supabase, athleteId);

  for (const id of ids) {
    const g = await stravaFetch<StravaGear>(athleteId, `/gear/${id}`);
    const local = localByKey.get(matchKey(g));

    // distance_m is always baseline (manual starting mileage — bought used,
    // or Strava won't let the athlete set an odometer) + the meters of our
    // own activities on this gear, recomputed fresh every sync (see
    // sumDistanceByGear for why not Strava's own total). First time a local
    // placeholder merges into a real Strava gear id, carry its baseline over
    // (falling back to its old manually-entered distance_m for rows created
    // before this field existed).
    const baseline =
      baselineById.get(id) ??
      Number(local?.baseline_m ?? local?.distance_m ?? 0);
    const mergedNickname = local?.nickname ?? g.nickname ?? null;

    // Fields the athlete can also edit in Splits (shoe form) take Strava's
    // value only when Strava's value changed since the last sync; otherwise
    // the row keeps what's there, so retiring or renaming a shoe in Splits
    // sticks. Whichever side changed most recently wins.
    const known = knownById.get(g.id);
    const current = known ?? (local ? { ...local } : null);
    const snapshot = (known?.strava_snapshot ?? null) as Record<
      string,
      unknown
    > | null;
    const strava = {
      name: g.name,
      brand_name: g.brand_name,
      model_name: g.model_name,
      description: g.description ?? null,
      retired: g.retired,
      primary_shoe: g.primary,
    };
    const pick = <K extends keyof typeof strava>(k: K): (typeof strava)[K] => {
      if (!current) return strava[k];
      // No snapshot yet (first sync since snapshots existed, or a local shoe
      // merging in): treat Strava as unchanged and keep the row's value.
      const changed = snapshot != null && snapshot[k] !== strava[k];
      return changed
        ? strava[k]
        : ((current as Record<string, unknown>)[k] as (typeof strava)[K]);
    };
    const primaryShoe = pick("primary_shoe");

    await supabase.from("gear").upsert(
      {
        id: g.id,
        athlete_id: athleteId,
        name: pick("name"),
        brand_name: pick("brand_name"),
        model_name: pick("model_name"),
        description: pick("description"),
        distance_m:
          baseline +
          (loggedByGear.get(g.id) ?? 0) +
          (local ? (loggedByGear.get(local.id) ?? 0) : 0),
        baseline_m: baseline,
        retired: pick("retired"),
        primary_shoe: primaryShoe,
        nickname: mergedNickname,
        strava_snapshot: strava,
        synced_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );

    // Splits keeps a single primary shoe (see saveShoe). If Strava just made
    // this one primary, clear the flag everywhere else.
    if (primaryShoe && !current?.primary_shoe) {
      await supabase
        .from("gear")
        .update({ primary_shoe: false })
        .eq("athlete_id", athleteId)
        .neq("id", g.id);
    }

    if (local && local.id !== g.id) {
      // Re-link any activities pointing at the old local id, then drop it.
      await supabase
        .from("activities")
        .update({ gear_id: g.id })
        .eq("athlete_id", athleteId)
        .eq("gear_id", local.id);
      await supabase
        .from("activity_gear_segments")
        .update({ gear_id: g.id })
        .eq("athlete_id", athleteId)
        .eq("gear_id", local.id);
      await supabase.from("gear").delete().eq("id", local.id);
      console.log(
        `[gear] merged local shoe "${g.name}" (${local.id}) → Strava ${g.id}`,
      );
    }
  }
}
