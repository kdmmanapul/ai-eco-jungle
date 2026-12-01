---
name: deploy-render
description: Prepare and check an EcoFight deploy to Render (blueprint, environment variables, migrations, the single-instance game server). Use when asked to deploy, set up Render, or check whether the project is ready to ship.
---

# Deploy to Render

The full guide is `documentation/deployment/render.md`, with the draft blueprint beside it (`render.yaml.example`) and the variables in `env-vars.md`. Read the guide first. This page is the checklist and the things that are easy to get wrong.

Deploying changes a live service that spectators are watching. Prepare and check everything, then ask the owner before any step that pushes, deploys, or touches the production database. The bash guard blocks database commands aimed at a remote host for the same reason.

## Before the first deploy

1. Copy `documentation/deployment/render.yaml.example` to `render.yaml` at the repo root (Render reads it from there) and check it against the current Render Blueprint reference; the example is a draft.
2. Confirm every variable in `env-vars.md` is either set in the blueprint or marked to be entered by hand in the Render dashboard. Secrets are entered by hand, never committed.
3. The game server must be on a paid instance type. A free web service sleeps when idle, which would stop the jungle.
4. The game server must run as exactly one instance, with autoscaling off.

## Every deploy

1. `pnpm -C web-app typecheck`, `test` and `lint` pass.
2. If the simulation changed: the harness passes, and if the snapshot shape changed, there is a migration from the previous `schemaVersion` with a test that restores an old snapshot.
3. If the database schema changed: the migration is committed, is safe to run while the old version is still serving (add before you remove), and has been run against a local database.
4. The health endpoints respond: `/api/health` on the web app, `/health` on the game server.

## What to remember about the game server

Render starts the new instance before it stops the old one. The old instance holds the Postgres advisory lock and keeps ticking until it receives `SIGTERM`; it then writes a final snapshot and releases the lock, and the new instance takes over from that snapshot. Spectators see a short pause and a reconnect. If a deploy ever shows two instances ticking, or the world jumping backward by more than a few seconds, treat it as an incident: the lock or the shutdown path is broken.

## After a deploy

Check the game server log for the lock hand-over and the restored tick number, open the site and confirm the world is moving, and confirm a signed-in test account can place a drop.

## Reporting

Say what you checked, what passed, what you did not run, and what is waiting for the owner's go-ahead.
