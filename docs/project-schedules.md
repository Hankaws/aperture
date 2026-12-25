# Recurring project tasks

Apply migrations through 0051 before serving the new build. Configure APERTURE_SCHEDULE_SECRET on the server and timer with the same randomly generated value of at least 32 characters. Keep it out of public client variables. The endpoint returns 503 when disabled and 401 for an invalid bearer token.

Have a trusted scheduler issue this HTTPS request every minute, including while the editor is closed. Substitute your deployment origin. The secret alone does not install a timer.

```sh
curl --fail --silent --show-error --request POST \
  --header "Authorization: Bearer $APERTURE_SCHEDULE_SECRET" \
  "$APERTURE_ORIGIN/api/schedules"
```

The response reports checked, queued, failed and continued counts. Continued are jobs of any account, scheduled or not, whose server ended before they finished: each call hands up to ten of them to the server that answers it. Monitor nonzero failures and timer downtime. Each tick starts up to 50 jobs, all on the server that answers it, and rotates through eligible schedules. When more are due at one time, the next tick takes them. Run on a persistent server or a host supporting background work through waitUntil. Allow the same execution window as existing background jobs.

In project settings choose Autonomous mode, allow background jobs, configure a budget and schedule a task. Runs use the saved workspace at enqueue time and the account's default model. No prior conversation or script approvals are included. Results appear on the agent board. Changes are proposed for review.

Intervals are 15–525600 minutes. Daily and weekly use 24 and 168 hours from the selected start, independent of daylight saving. At most one outstanding occurrence per schedule is dispatched by the timer. Overlapping timer calls, from one server or several, start it once. Retrying an older run by hand is not held back by a newer one. Missed intervals coalesce into one run. Full slots, exhausted budgets and disabled permissions defer admission. Model steps can still fail when the remaining budget cannot cover a reservation. Pause cancels pending copies. Resuming waits one full interval. Use the board to stop a running job.
