# InsightX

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

The root `render.yaml` defines a FastAPI web service and a React static site. After the project is pushed to GitHub:

1. In Render, create a new **Blueprint** and connect the InsightX repository.
2. Enter your Gemini API key when Render asks for `GEMINI_API_KEY`. Do not put the key in GitHub or `render.yaml`.
3. Deploy both services. The frontend and backend URLs in `render.yaml` are `insightx-web.onrender.com` and `insightx-api.onrender.com`; update those names consistently if Render requires different names.

The Blueprint uses Render's free services for a demo. Free web services can sleep after inactivity, and their filesystem is temporary. Uploaded files and the SQLite database can disappear when the backend restarts or redeploys. Use persistent storage before relying on it for long-term data.

## Environment settings

Backend settings are listed in `backend/.env.example`. The frontend setting is in `frontend/.env.example`. Never commit real `.env` files or API keys.
