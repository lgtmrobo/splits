-- What Strava last reported for a shoe's editable fields (name, brand_name,
-- model_name, description, retired, primary). Gear sync compares against
-- this so it only applies a field when Strava's value actually changed,
-- instead of overwriting edits made in Splits (e.g. retiring a shoe) on
-- every sync. Null means "not synced since this column existed" and is
-- treated as unchanged, so existing rows keep their current values.
alter table public.gear
  add column if not exists strava_snapshot jsonb;
