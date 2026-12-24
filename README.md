# Mizzy Kids Essentials — Stall Billing Software

Lightweight, offline-ready billing & pastel PDF invoice app built with **zero external dependencies** and **Node.js built-in SQLite (`node:sqlite`)**.

## Quick Start (Laptop)
1. Double-click **`start-stall.bat`** (Windows), or run `node server.js`.
2. **Laptop:** http://127.0.0.1:3456
3. **Phone (same Wi-Fi / hotspot):** Open the `Mobile URL` shown in the terminal (e.g. `http://192.168.1.42:3456`).

## Easy Push-to-Deploy (No Coding Setup)

This folder is already pre-configured with `Dockerfile`, `railway.json`, and `render.yaml`:

### Option A: Railway (Best — keeps your bills saved safely)
1. Upload this folder (`kids-stall-billing`) to a **private GitHub repo**.
2. Go to **https://railway.com** → Sign in with GitHub → **New Project → Deploy from GitHub repo** → pick your repo.
3. Railway automatically builds & gives you a live `https://...up.railway.app` link!
4. Click your service → **Volumes → Add Volume** → Mount path: `/app/data` (so your SQLite bills stay safe even after restarts/re-deploys!).

### Option B: Render (Free — export Excel daily as backup)
1. Upload this folder to a **private GitHub repo**.
2. Go to **https://render.com** → **New → Blueprint** → pick your repo (auto-reads `render.yaml`).
3. Click **Apply** — live `https://...onrender.com` link in ~2 minutes!
4. *(Render free tier resets local files when it sleeps — click **Bills → Export → Excel** at the end of each day as backup.)*

## Backup
Your SQLite database is stored in `data/stall.sqlite` (ignored by Git so code pushes never overwrite saved bills).
