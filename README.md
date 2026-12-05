# MetroSetu – Smart Last-Mile Commute & Crowd Copilot

MetroSetu helps metro commuters pick the right boarding/alighting platform, best exit gate, crowd buffer, and last-mile transport option—with OpenStreetMap place picking, disruption simulations, and a multilingual Voice Commute Assistant (`EN` / `हिंदी` / `मराठी`).

> **Note:** Transit data in `backend/data/transit.json` is simulated sample data for demonstration.

## Architecture

- **Backend (`backend/`):** Python + Django + `django-cors-headers` + `google-genai` (stateless JSON backend, no database or auth). All stations, exits, destinations, transport options, and crowd bands are read directly from `backend/data/transit.json`.
- **Frontend (`frontend/`):** React (Vite) + Tailwind CSS + Leaflet (OpenStreetMap + Nominatim) + Web Speech API Voice Assistant.

## API Endpoints

- `GET /api/stations` — Returns line metadata, time bands, and stations/exits/destinations from `backend/data/transit.json`.
- `POST /api/recommend` — Computes platform, exit, crowd advisory, ranked last-mile options, transfer buffer breakdown, alternate route (on disruptions), and Gemini explanation (with 5s timeout + template fallback).
- `POST /api/resolve-place` — Resolves nearby/keyword places using `transit.json` aliases + Gemini structured JSON for OpenStreetMap pinning.
- `POST /api/assistant` — Multilingual commute doubt resolver (`en` / `hi` / `mr`) grounded strictly in `transit.json` with 5s timeout + rule fallback.

## Local Setup

### 1. Backend (Django)

```bash
cd backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Edit .env and add your GEMINI_API_KEY (optional; falls back cleanly without it)

python manage.py runserver 127.0.0.1:8000
```

Run backend tests:
```bash
python manage.py test commute -v 2
```

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173/`.

## Hosting on GitHub

1. **Frontend (GitHub Pages):**
   - Workflow: `.github/workflows/deploy-pages.yml` automatically runs backend Django tests, enables GitHub Pages, builds the Vite frontend, and deploys to `https://prashantxbuilds.github.io/MetroSetu/`.
   - If Pages was not previously toggled on, the workflow uses `actions/configure-pages@v5` (`enablement: true`), or you can confirm **Settings → Pages → Source: GitHub Actions**.
2. **Backend (Render / Railway / Python host):**
   - A `render.yaml` Blueprint and `backend/Procfile` (`gunicorn`) are included for 1-click deployment of the Django API.
   - Set `GEMINI_API_KEY` on your backend host, then either set the GitHub repository variable `VITE_API_BASE_URL` (under **Settings → Secrets and variables → Actions → Variables**) or paste your live backend URL directly in the frontend connection prompt / `?api=https://your-backend-url`.
3. **Note on Secrets:** `backend/.env` is excluded via `.gitignore` and never committed.
