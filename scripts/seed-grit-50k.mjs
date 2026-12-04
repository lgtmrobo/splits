#!/usr/bin/env node
// Seed the Grit Series Newport Coast 50K (May 8 2027, Crystal Cove) race row
// and its training block: post-Rose Bowl trail block (Jan 18 → Feb 26),
// honeymoon maintenance (Feb 26 → Mar 19), rebuild → big weekends → taper.
// Achilles-aware: softened vert ramp, hike anything over ~10%.
// Run:  node scripts/seed-grit-50k.mjs [--dry-run]
// Then: node scripts/import-race-course-gpx.mjs "<RACE_NAME>" docs/courses/jwgs-newport-coast-50k.gpx

import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadEnv() {
  const raw = readFileSync(join(__dirname, "..", ".env.local"), "utf8");
  for (const line of raw.split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
loadEnv();

const DRY_RUN = process.argv.includes("--dry-run");
const MI = 1609.34;

const ATHLETE_ID = "d5c3678a-cbe2-48fe-a4be-1881f719ba92";
const RACE_NAME = "Grit Series Newport Coast 50K";
const RACE_DATE = "2027-05-08";
const PLAN_NAME = "Grit 50K Build";
const PLAN_START = "2027-01-18";
const GOAL_TIME_S = 6 * 3600;

const DIRT_EASY = "Dirt Mulholland from Reseda Blvd (not Caballero Canyon).";
const HILLS_NOTE =
  "Steady climbing on a moderate grade (Franklin fire road / Dirt Mulholland). Power-hike anything over ~10%. Fryman/Wilacre repeats only once the Achilles has been quiet for 2 weeks.";
const LONG_NOTE =
  "Trail long run. Hike climbs over ~10%. Fuel 200–300 cal/hr from the first hour. Time cap wins over distance. Achilles gate: sore the next morning → repeat this step next weekend instead of moving up.";
const B2B_NOTE = "Back-to-back on tired legs. Easy effort by feel; road is fine if the Achilles is talking.";
const HONEYMOON_NOTE = "Honeymoon maintenance: easy by HR, heat/humidity will slow pace 30–60 s/mi. Skipping is fine.";

// [date, type, miles, description, notes?]
const RUNS = [
  // Wk 0 · Rose Bowl recovery
  ["2027-01-18", "rest", null, "Rest · post-Rose Bowl"],
  ["2027-01-21", "recovery", 4, "4 mi very easy · post-Rose Bowl"],
  ["2027-01-23", "easy", 7, "7 mi easy · dirt", DIRT_EASY],
  ["2027-01-24", "recovery", 4, "4 mi recovery"],
  // Wk 1
  ["2027-01-25", "workout", 5, "5 mi w/ steady climbing", HILLS_NOTE],
  ["2027-01-28", "easy", 6, "6 mi easy"],
  ["2027-01-30", "long", 12, "12 mi trail long · ~1,200 ft · cap 2:30", LONG_NOTE],
  ["2027-01-31", "recovery", 4, "4 mi trail · back-to-back", B2B_NOTE],
  // Wk 2
  ["2027-02-01", "workout", 6, "6 mi w/ steady climbing", HILLS_NOTE],
  ["2027-02-04", "easy", 6, "6 mi easy"],
  ["2027-02-06", "long", 14, "14 mi trail long · ~1,800 ft · cap 3:00", LONG_NOTE],
  ["2027-02-07", "easy", 5, "5 mi trail · back-to-back", B2B_NOTE],
  // Wk 3
  ["2027-02-08", "workout", 6, "6 mi w/ steady climbing", HILLS_NOTE],
  ["2027-02-11", "easy", 7, "7 mi easy"],
  ["2027-02-13", "long", 16, "16 mi trail long · ~2,400 ft · cap 3:20", LONG_NOTE],
  ["2027-02-14", "easy", 5, "5 mi trail · back-to-back", B2B_NOTE],
  // Wk 4 · peak
  ["2027-02-15", "workout", 6, "6 mi w/ steady climbing", HILLS_NOTE],
  ["2027-02-18", "easy", 7, "7 mi easy"],
  ["2027-02-20", "long", 18, "18 mi trail long · ~2,800 ft · cap 3:45 · peak", LONG_NOTE],
  ["2027-02-21", "easy", 6, "6 mi trail · back-to-back", B2B_NOTE],
  // Wk 5 · absorb before flying
  ["2027-02-22", "easy", 5, "5 mi easy"],
  ["2027-02-24", "easy", 4, "4 mi easy"],
  ["2027-02-26", "recovery", 3, "3 mi shakeout · fly LAX 10:05 PM"],
  // Honeymoon
  ["2027-02-28", "rest", null, "Rest · land Singapore 7:50 AM", "Walk outside in daylight to reset the clock (+16 h)."],
  ["2027-03-01", "recovery", 3, "30 min shakeout · Singapore", HONEYMOON_NOTE],
  ["2027-03-03", "easy", 4.5, "40 min easy · Singapore (MacRitchie / East Coast Park)", `${HONEYMOON_NOTE} Out before 7 AM.`],
  ["2027-03-05", "easy", 3, "30 min easy · KL (optional, treadmill ok)", HONEYMOON_NOTE],
  ["2027-03-07", "easy", 4, "35 min easy · Ubud (Campuhan Ridge)", `${HONEYMOON_NOTE} Early morning.`],
  ["2027-03-08", "workout", 5, "Mt Batur sunrise hike · ~2,300 ft · ~4 hr", "Hike, don't run. ~2 AM pickup from Ubud. Rest the day after."],
  ["2027-03-10", "easy", 4.5, "40 min easy · Canggu beach", `${HONEYMOON_NOTE} Low tide, firm sand by the water (Echo Beach → Berawa). Avoid soft sand for the Achilles.`],
  ["2027-03-14", "easy", 3.5, "30–35 min easy · Maldives", HONEYMOON_NOTE],
  ["2027-03-16", "easy", 3.5, "30 min easy · Maldives (incline treadmill option)", `${HONEYMOON_NOTE} Treadmill at 8–10% incline if the resort has one.`],
  // Rebuild
  ["2027-03-20", "rest", null, "Rest · jet lag"],
  ["2027-03-22", "easy", 4, "4 mi easy"],
  ["2027-03-25", "easy", 5, "5 mi easy"],
  ["2027-03-27", "long", 9, "9 mi trail · easy", "First trail long run back. Easy, no vert targets."],
  ["2027-03-28", "recovery", 4, "4 mi recovery"],
  ["2027-03-29", "workout", 5, "5 mi w/ steady climbing", HILLS_NOTE],
  ["2027-04-01", "easy", 6, "6 mi easy"],
  ["2027-04-03", "long", 14, "14 mi trail long · ~2,000 ft · cap 3:00", LONG_NOTE],
  ["2027-04-04", "easy", 5, "5 mi trail · back-to-back", B2B_NOTE],
  // Big weekends
  ["2027-04-05", "workout", 6, "6 mi w/ steady climbing", HILLS_NOTE],
  ["2027-04-08", "easy", 6, "6 mi easy"],
  ["2027-04-10", "long", 19, "19 mi · Crystal Cove course recon · ~2,700 ft · cap 4:00", `${LONG_NOTE} Full race kit + race fueling. Recon the mi 9.8–10.7 climb (10% avg, hike it) and the mi 29–30 descent.`],
  ["2027-04-11", "easy", 7, "7 mi trail · back-to-back", B2B_NOTE],
  ["2027-04-12", "easy", 5, "5 mi easy"],
  ["2027-04-15", "easy", 7, "7 mi easy"],
  ["2027-04-17", "long", 20, "20 mi trail long · ~3,000 ft · cap 4:00 · biggest", `${LONG_NOTE} Backbone Trail or Topanga.`],
  ["2027-04-18", "easy", 8, "8 mi trail · back-to-back", B2B_NOTE],
  // Taper
  ["2027-04-19", "easy", 5, "5 mi easy"],
  ["2027-04-22", "easy", 6, "6 mi easy"],
  ["2027-04-24", "long", 12, "12 mi trail · taper", "Easy effort, moderate vert."],
  ["2027-04-25", "recovery", 5, "5 mi recovery"],
  ["2027-04-26", "easy", 5, "5 mi easy"],
  ["2027-04-29", "easy", 5, "5 mi easy"],
  ["2027-05-01", "long", 8, "8 mi trail · taper"],
  ["2027-05-02", "recovery", 4, "4 mi recovery"],
  // Race week
  ["2027-05-03", "easy", 4, "4 mi easy"],
  ["2027-05-05", "easy", 3, "3 mi easy w/ 4×100m strides"],
  ["2027-05-07", "recovery", 2, "2 mi shakeout"],
  ["2027-05-08", "race", 31.1, RACE_NAME],
];

function printPlan() {
  let weekMiles = 0;
  let weekStart = null;
  for (const [date, type, miles, desc] of RUNS) {
    const d = new Date(`${date}T12:00:00`);
    const monday = new Date(d);
    monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const wk = monday.toISOString().slice(0, 10);
    if (wk !== weekStart) {
      if (weekStart) console.log(`  ── ${weekMiles.toFixed(1)} mi`);
      weekStart = wk;
      weekMiles = 0;
      console.log(`\nWeek of ${wk}`);
    }
    weekMiles += miles ?? 0;
    console.log(`  ${date} ${d.toDateString().slice(0, 3)}  ${type.padEnd(8)} ${desc}`);
  }
  console.log(`  ── ${weekMiles.toFixed(1)} mi`);
}

printPlan();
if (DRY_RUN) {
  console.log("\n(dry run — nothing written)");
  process.exit(0);
}

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

const { data: existingPlan } = await sb
  .from("training_plans")
  .select("id")
  .eq("athlete_id", ATHLETE_ID)
  .eq("name", PLAN_NAME)
  .maybeSingle();
if (existingPlan) {
  console.error(`\nPlan "${PLAN_NAME}" already exists (${existingPlan.id}); not re-seeding.`);
  process.exit(1);
}

let { data: race } = await sb
  .from("races")
  .select("id")
  .eq("athlete_id", ATHLETE_ID)
  .eq("name", RACE_NAME)
  .eq("race_date", RACE_DATE)
  .maybeSingle();
if (!race) {
  const { data, error } = await sb
    .from("races")
    .insert({
      athlete_id: ATHLETE_ID,
      name: RACE_NAME,
      race_date: RACE_DATE,
      distance_m: Math.round(31.1 * MI),
      location: "Crystal Cove State Park, Newport Coast, CA",
      goal_time_s: GOAL_TIME_S,
      status: "upcoming",
      notes:
        "NOT REGISTERED YET — sign up early Jan 2027 (check price tiers). Goal: completion at easy effort, ~6 h. Fire roads + singletrack, ~4,900 ft per course GPX. Hike the mi 9.8–10.7 climb (10% avg).",
    })
    .select("id")
    .single();
  if (error) throw error;
  race = data;
  console.log(`\n  race inserted (${race.id})`);
}

const { data: plan, error: planErr } = await sb
  .from("training_plans")
  .insert({
    athlete_id: ATHLETE_ID,
    name: PLAN_NAME,
    start_date: PLAN_START,
    end_date: RACE_DATE,
    goal_race_id: race.id,
    active: true,
    notes:
      "16 weeks · Rose Bowl recovery → trail block (12→18 mi long runs, Achilles-aware vert) → honeymoon maintenance (SG/KL/Bali/Maldives) → rebuild → big weekends Apr 10 (Crystal Cove recon) & Apr 17 → taper.",
  })
  .select("id")
  .single();
if (planErr) throw planErr;
console.log(`  plan inserted (${plan.id})`);

const { error: raceLinkErr } = await sb.from("races").update({ plan_id: plan.id }).eq("id", race.id);
if (raceLinkErr) throw raceLinkErr;

const rows = RUNS.map(([date, type, miles, description, notes]) => ({
  plan_id: plan.id,
  scheduled_date: date,
  workout_type: type,
  target_distance_m: miles == null ? null : Math.round(miles * MI),
  description,
  notes: notes ?? null,
}));
const { error: runsErr } = await sb.from("planned_runs").insert(rows);
if (runsErr) throw runsErr;
console.log(`  ${rows.length} planned runs inserted`);
console.log("Done.");
