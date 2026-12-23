import { paidCohort } from "./founder.server.ts";
import { planById } from "./plans.ts";

type Database = { query<T>(sql: string, params: unknown[]): Promise<T[]> };
type Day = {
  day: string;
  age: number;
  pro: number;
  team: number;
  seats: number;
  low: number;
  high: number;
  free: number;
  converted: number;
  retained: number;
};

// One insert wins per UTC day. Only that writer advances the cohort markers,
// in the same statement. No identifiers are copied into the history table.
export async function captureFounderDay(db: Database) {
  const today = "(now() at time zone 'UTC')::date";
  const existing = await db.query(`select 1 from founder_daily where day=${today}`, []);
  if (existing.length) return;
  const pro = planById("pro"),
    team = planById("team");
  await db.query(
    `${paidCohort}, cohort as materialized (
   select u.user_id,u.founder_segment as previous,p.plan,p.units,p.possible_discount,
    case when p.counted then 'paid'
         when u.plan='hobby' and u.billing_subscription_id is null then 'free' end as segment
   from user_settings u join "user" a on a.id=u.user_id
   left join paid p on p.user_id=u.user_id
 ), saved as (
   insert into founder_daily(day,free_accounts,pro,team,seats,low_usd,high_usd,converted,retained)
   select ${today},count(*) filter(where segment='free'),
    count(*) filter(where segment='paid' and plan='pro'),
    count(*) filter(where segment='paid' and plan='team'),
    coalesce(sum(units) filter(where segment='paid'),0),
    coalesce(sum(units::bigint * case when plan='pro' then
      case when possible_discount then $1::int else $2::int end else
      case when possible_discount then $3::int else $4::int end end) filter(where segment='paid'),0),
    coalesce(sum(units::bigint * case when plan='pro' then $2::int else $4::int end) filter(where segment='paid'),0),
    count(*) filter(where previous='free' and segment='paid'),
    count(*) filter(where previous='paid' and segment='paid')
    from cohort on conflict(day) do nothing returning day
 )
 update user_settings u set founder_segment=c.segment from cohort c
 where exists(select 1 from saved) and u.user_id=c.user_id
 and c.previous is distinct from c.segment`,
    [
      pro.foundingMonthly ?? pro.monthly,
      pro.monthly,
      team.foundingMonthly ?? team.monthly,
      team.monthly,
    ],
  );
}

export async function founderHistory(db: Database) {
  const rows = await db.query<Day>(
    `select day::text, (now() at time zone 'UTC')::date-day as age,pro,team,seats,low_usd::float8 as low,high_usd::float8 as high,
 free_accounts as free,converted,retained from founder_daily
 where day between (now() at time zone 'UTC')::date-30 and (now() at time zone 'UTC')::date order by day desc`,
    [],
  );
  return rows
    .filter((row) => row.age < 30)
    .map((r, i) => {
      const prev = rows[i + 1];
      const adjacent = prev && Date.parse(r.day) - Date.parse(prev.day) === 86400000;
      const base = adjacent ? prev.pro + prev.team : null;
      return {
        day: r.day,
        age: r.age,
        pro: r.pro,
        team: r.team,
        seats: r.seats,
        low: r.low,
        high: r.high,
        growth: base === null ? null : r.pro + r.team - base,
        conversion: adjacent && prev.free ? r.converted / prev.free : null,
        churn: base ? (base - r.retained) / base : null,
      };
    });
}
