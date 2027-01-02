# Usage and limits

Open **Usage** (`mod+u`) and enable **Show in Usage** for each provider you want scanned under **Settings → Providers**. This allows reading local history and, for some providers, sign-in data. Costs estimate API prices and can differ from your bill. `/wrapped` shows your year.

Scanned history defaults to 92 days. Change `usageHistoryRetentionDays` in `userdata/settings.json`. Views cover up to 90 days.

**Compare models**: Select **Slopalytics** in Usage on web or desktop to open [slopalytics.com](https://slopalytics.com/) inside the tracker. It loads only when selected and doesn't receive your T3 usage data.

## Automatic Codex routing

In **Usage → Limits**, choose a project under **Codex accounts** and turn on **Auto routing**. Only enable this for projects whose code and conversation history may be shared with every listed account. A newly added account is not included until you opt in again. Turning Auto off keeps each conversation on its current account.

Auto checks the next turn, including a queued turn when it starts. It does not interrupt a running response, replay a failed request, change the model or spend a reset credit. It uses the weekly or monthly work-schedule pace (session pace if that is the only window), and treats exhausted plan windows as hard stops. If all available accounts are at or ahead of pace, the closest to pace wins. A proxy must identify a single matching account to be picked automatically.

The pool totals add percentage points, not tokens: two accounts at 70% and 40% remaining show **110% of 200%** even if the plans have different capacities. Select a segment for details. **Compact** hides the reset and catch-up times without changing routing.

## Read usage from the CLI

Run these commands on the machine hosting your T3 Code server. Each prints one JSON object for the running local environment. Use `--base-dir /path/to/t3-home` or `T3CODE_HOME` to select another local server.

```sh
t3 usage limits
t3 usage tokens
t3 usage cost --since 2026-09-01 --until 2026-09-26
```

`limits` reads cached quotas, counts duplicate accounts once, and reports remaining percentages, reset times, and when each account was checked. HTTP quotas appear under `quotaSources`. Check `notices` for failed readings. The command never refreshes providers or spends reset credits.

Dates are inclusive UTC. Check `unpricedRecords` for missing prices and `accessRequests` for providers awaiting permission.

## Custom model prices and filtering

- **Custom prices & model mapping**: Open the environment dropdown on **Usage → Model prices** (or click **Set price** on an unpriced model) to set USD per million input/output/cache tokens, or set **Map to** to merge a preview/alias model ID into a target model's totals.
- **Filter models**: Add `usageModelFilter` to `<t3-home>/userdata/settings.json` (applied before **Map to**):

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

## Subscription limits

**Usage → Limits** pools subscription quotas per provider across connected environments and hubs (deduplicating the same account signed in on multiple machines).

Use `/usage-limits` for the current model. Pure API keys rarely report quotas. Antigravity can count the same Google account once per environment. It hides Claude and GPT limits until you use some of them. To always see them, turn on **Other models** in the **…** menu next to Antigravity. **Use reset** spends banked Codex or Claude reset credits where supported.

- **Even pace**: Open an account segment to see how much quota would be left if you used it evenly. If you've used more than that pace allows, the estimate shows how long to pause all usage on that account to get back on pace.
- **Work schedule**: In **Settings → Threads → Usage limits**, choose the days and hours shared by your subscriptions. The default is Monday–Friday, 07:00–17:00 in your system time zone. Pace advances only during those hours, but the wait includes nights and days off. A window with no working hours shows no pace estimate. Turn the schedule off to count every hour. Your provider's reset time doesn't change.

## Connect a CLIProxyAPI hub

Open **Settings → Providers → Usage sources → Add source → CLIProxyAPI hub** (**Add usage source** on mobile), choose the environment, and enter the hub URL and management key. Pools Codex, Claude, and Grok accounts under **Usage → Limits** (including Codex **Use reset**). Configure the provider's endpoint to the same URL if you want threads to display that hub's limits.

If Claude threads run through the hub, also [set it up to keep Claude's prompt cache](./providers-claude.md#openrouter-and-local-routers).

## Connect an HTTP quota source

Open **Settings → Providers → Usage sources → Add source → HTTP quota source** (**Add usage source** on mobile) with a GET endpoint (and optional bearer token) returning:

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "My coding plan",
      "providerInstanceId": "work-codex",
      "windows": [
        {
          "id": "monthly",
          "kind": "monthly",
          "label": "Monthly budget",
          "usedPercent": 35,
          "resetsAt": "2026-12-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

`kind` is `session`, `weekly`, `monthly`, or `other`. Setting `providerInstanceId` binds the quota windows to that instance's thread details card.
