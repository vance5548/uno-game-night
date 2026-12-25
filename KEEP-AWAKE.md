# Keep the game server awake

Render free web services sleep after 15 minutes without traffic. A free UptimeRobot monitor checks the health endpoint every 5 minutes. This keeps the server awake.

## Set up the free monitor

1. Open [UptimeRobot](https://uptimerobot.com/) and create a free account. No credit card is needed.
2. In the dashboard, click **+ Add New Monitor**.
3. Set **Monitor Type** to **HTTP(s)**.
4. Set **Friendly Name** to `ONE game server`.
5. Set **URL** to `https://uno-game-night.onrender.com/healthz`.
6. Set **Monitoring Interval** to **5 minutes**. The free plan checks every 5 minutes.
7. Keep your email selected so you get an alert if the check fails.
8. Click **Create Monitor**.

The free plan allows 50 monitors. A reply with status 200 marks the server as up.

## Check that it works

- Wait for the first check. It can take up to 5 minutes. The monitor should show **Up**.
- Open `https://uno-game-night.onrender.com/healthz` in a browser. It should show `{"ok":true,"rooms":0}`.

The server can still sleep if the monitor is paused, deleted, or changed.

## First visit while the server sleeps

A new phone has no saved app files yet. Until the server wakes, the browser shows Render's own loading page. It does not show the app's waking message.

The app's waking message and timeout error show only when the app is already cached from an earlier visit.

## GitHub workflow (manual backup)

The workflow in `.github/workflows/keep-awake.yml` has no timer. GitHub timer runs started late or did not start.

To send one ping by hand, open the repository **Actions** tab, select **Keep ONE awake (manual backup)**, and click **Run workflow**. The job log shows the reply from `/healthz`.
