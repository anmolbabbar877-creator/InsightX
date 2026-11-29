# InsightX

**Live website:** [Open InsightX](https://insightx-web.onrender.com)

InsightX is a React and FastAPI data analytics app for CSV/XLSX uploads, data quality checks, charts, machine-learning experiments, PDF reports, and Gemini-assisted analysis.

## Run locally

### Backend

In PowerShell:

```powershell
cd backend
py -3 -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Open `backend/.env` and replace `your_gemini_api_key_here` with your own Gemini API key. Keep that file private; it is excluded from Git.

Start the API:

```powershell
python -m uvicorn app.main:app --reload
```

The API docs are at `http://127.0.0.1:8000/docs`.

### Frontend

Open a second terminal:

```powershell
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. The frontend uses `http://127.0.0.1:8000/api` by default. To override it locally, copy `frontend/.env.example` to `frontend/.env` and set `VITE_API_URL`.

## Deploy to Render

The root `render.yaml` configures the FastAPI backend and React website on Render. The live website is [InsightX](https://insightx-web.onrender.com).

The Gemini API key is stored in Render as the `GEMINI_API_KEY` environment variable. Never put the key in GitHub or `render.yaml`.

Render's free services can sleep after inactivity, and the backend's temporary file storage can lose uploaded files and its SQLite database after a restart or redeploy. Use persistent storage before relying on it for long-term data.

## Environment settings

Backend settings are listed in `backend/.env.example`; frontend settings are in `frontend/.env.example`. Never commit real `.env` files or API keys.

