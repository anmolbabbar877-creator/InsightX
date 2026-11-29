import os
import re
import json
import uuid
import sqlite3
from pathlib import Path
from datetime import datetime
from typing import Optional

import numpy as np
import pandas as pd

from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sklearn.cluster import KMeans
from sklearn.preprocessing import StandardScaler
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.model_selection import train_test_split
from sklearn.metrics import (
    accuracy_score,
    mean_absolute_error,
    mean_squared_error,
    r2_score,
    classification_report
)
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
try:
    from google import genai
    from google.genai import types as genai_types
except ImportError:
    genai = None
    genai_types = None


# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent.parent
UPLOAD_DIR = BASE_DIR / "uploads"
DATA_DIR = BASE_DIR / "data"

UPLOAD_DIR.mkdir(exist_ok=True)
DATA_DIR.mkdir(exist_ok=True)

load_dotenv(BASE_DIR / ".env", override=True)

DB_PATH = DATA_DIR / "insightx.db"

app = FastAPI(
    title="InsightX API",
    description="AI-powered data analytics platform",
    version="1.0.0"
)

origins = [
    x.strip()
    for x in os.getenv(
        "FRONTEND_ORIGIN",
        "http://localhost:5173"
    ).split(",")
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)


# --------------------------------------------------
# DATABASE
# --------------------------------------------------

def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS datasets (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                filepath TEXT NOT NULL,
                uploaded_at TEXT NOT NULL,
                rows INTEGER,
                columns_count INTEGER
            )
        """)
        conn.commit()


init_db()


def save_dataset_metadata(dataset_id, filename, filepath, rows, cols):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO datasets
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                dataset_id,
                filename,
                str(filepath),
                datetime.now().isoformat(),
                rows,
                cols
            )
        )
        conn.commit()


def get_dataset_path(dataset_id):
    with sqlite3.connect(DB_PATH) as conn:
        result = conn.execute(
            "SELECT filepath FROM datasets WHERE id=?",
            (dataset_id,)
        ).fetchone()

    if not result:
        raise HTTPException(404, "Dataset not found")

    path = Path(result[0]).resolve()

    if not path.is_relative_to(UPLOAD_DIR.resolve()):
        raise HTTPException(400, "Invalid dataset path")

    if not path.exists():
        raise HTTPException(404, "Dataset file missing")

    return path


def get_dataset(dataset_id):
    path = get_dataset_path(dataset_id)

    try:
        if path.suffix.lower() == ".csv":
            return pd.read_csv(path)
        return pd.read_excel(path, engine="openpyxl")
    except Exception as exc:
        raise HTTPException(400, f"Cannot read dataset: {exc}")


def get_latest_dataset():
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute(
            """
            SELECT id FROM datasets
            ORDER BY uploaded_at DESC LIMIT 1
            """
        ).fetchone()

    if not row:
        raise HTTPException(404, "Upload a dataset first")

    return row[0]


# --------------------------------------------------
# DATA HELPERS
# --------------------------------------------------

def clean_value(value):
    if pd.isna(value):
        return None

    if isinstance(value, (np.integer,)):
        return int(value)

    if isinstance(value, (np.floating,)):
        return float(value)

    if isinstance(value, np.ndarray):
        return value.tolist()

    if isinstance(value, pd.Timestamp):
        return value.isoformat()

    return value


def dataframe_summary(df):
    numeric = df.select_dtypes(include=np.number)
    categorical = df.select_dtypes(exclude=np.number)

    missing = int(df.isna().sum().sum())
    total = int(df.size)

    correlations = numeric.corr().replace(
        [np.inf, -np.inf], np.nan
    ).fillna(0)

    correlation_data = []

    for col in correlations.columns:
        for other in correlations.columns:
            if col < other:
                correlation_data.append({
                    "x": col,
                    "y": other,
                    "value": round(
                        float(correlations.loc[col, other]), 3
                    )
                })

    stats = {}

    for col in numeric.columns:
        stats[col] = {
            "mean": clean_value(numeric[col].mean()),
            "median": clean_value(numeric[col].median()),
            "min": clean_value(numeric[col].min()),
            "max": clean_value(numeric[col].max()),
            "std": clean_value(numeric[col].std())
        }

    outliers = {}

    for col in numeric.columns:
        series = numeric[col].dropna()

        if len(series) < 4:
            outliers[col] = 0
            continue

        q1 = series.quantile(0.25)
        q3 = series.quantile(0.75)
        iqr = q3 - q1

        outliers[col] = int(
            ((series < q1 - 1.5 * iqr) |
             (series > q3 + 1.5 * iqr)).sum()
        )

    return {
        "rows": int(df.shape[0]),
        "columns": int(df.shape[1]),
        "missing_values": missing,
        "missing_percentage": round(
            missing / total * 100, 2
        ) if total else 0,
        "duplicate_rows": int(df.duplicated().sum()),
        "numeric_columns": list(numeric.columns),
        "categorical_columns": list(categorical.columns),
        "column_names": list(df.columns),
        "statistics": stats,
        "correlations": correlation_data,
        "outliers": outliers
    }


# --------------------------------------------------
# GEMINI MODEL DISCOVERY
# --------------------------------------------------

def get_gemini_client():
    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    if not api_key:
        raise HTTPException(
            503,
            "Gemini API key is not configured. Add it to backend/.env."
        )

    if genai is None:
        raise HTTPException(
            503,
            "Google Gen AI SDK is not installed."
        )

    return genai.Client(
        api_key=api_key,
        http_options=genai_types.HttpOptions(
            timeout=15000,
            retryOptions=genai_types.HttpRetryOptions(attempts=1)
        )
    )


def discover_gemini_models():
    client = get_gemini_client()

    try:
        models = list(client.models.list())
    except Exception as exc:
        raise HTTPException(
            502,
            f"Gemini model discovery failed: {str(exc)[:250]}"
        )

    available = []

    for model in models:
        name = getattr(model, "name", None)

        if not name:
            continue

        name = name.replace("models/", "")

        actions = (
            getattr(model, "supported_actions", None)
            or getattr(model, "supported_generation_methods", None)
            or []
        )

        action_names = [
            str(action).lower() for action in actions
        ]

        # Older API responses may omit capability information.
        if actions and not any(
            "generatecontent" in action
            for action in action_names
        ):
            continue

        if "gemini" not in name.lower():
            continue

        available.append(name)

    return sorted(set(available))




def choose_gemini_model(models):
    configured = os.getenv("GEMINI_MODEL", "").strip()
    configured = configured.removeprefix("models/")

    if configured:
        if configured in models:
            return configured

        raise HTTPException(
            503,
            f"Configured Gemini model '{configured}' is not available. "
            "Check /api/gemini/models."
        )

    if not models:
        raise HTTPException(
            503,
            "No Gemini generation models are available for this API key."
        )

    flash_models = [
        model for model in models
        if "flash" in model.lower()
        and "image" not in model.lower()
        and "tts" not in model.lower()
    ]

    if flash_models:
        return sorted(flash_models)[0]

    return sorted(models)[0]


# --------------------------------------------------
# REQUEST MODELS
# --------------------------------------------------

class QuestionRequest(BaseModel):
    question: str
    dataset_id: Optional[str] = None


class MLRequest(BaseModel):
    dataset_id: Optional[str] = None
    target: Optional[str] = None
    task: str = "auto"
    algorithm: str = "random_forest"


# --------------------------------------------------
# ROUTES
# --------------------------------------------------

@app.get("/")
def home():
    return {
        "name": "InsightX API",
        "status": "running",
        "version": "1.0.0"
    }


@app.get("/api/health")
def health():
    return {"status": "healthy"}


@app.get("/api/datasets")
def list_datasets():
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """
            SELECT * FROM datasets
            ORDER BY uploaded_at DESC
            """
        ).fetchall()

    return [dict(row) for row in rows]


@app.post("/api/upload")
async def upload_dataset(file: UploadFile = File(...)):
    filename = Path(file.filename or "").name

    if Path(filename).suffix.lower() not in [".csv", ".xlsx", ".xls"]:
        raise HTTPException(
            400,
            "Only CSV, XLSX and XLS files are supported."
        )

    content = await file.read()

    if not content:
        raise HTTPException(400, "Uploaded file is empty.")

    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(413, "Maximum upload size is 25 MB.")

    dataset_id = str(uuid.uuid4())
    suffix = Path(filename).suffix.lower()
    filepath = UPLOAD_DIR / f"{dataset_id}{suffix}"

    try:
        filepath.write_bytes(content)

        if suffix == ".csv":
            df = pd.read_csv(filepath)
        else:
            df = pd.read_excel(filepath, engine="openpyxl")

        if df.empty:
            raise ValueError("Dataset has no data rows.")

        if len(df.columns) > 200:
            raise ValueError("Maximum 200 columns supported.")

        save_dataset_metadata(
            dataset_id,
            filename,
            filepath,
            len(df),
            len(df.columns)
        )

        return {
            "message": "Dataset uploaded successfully",
            "dataset_id": dataset_id,
            "filename": filename,
            "rows": len(df),
            "columns": len(df.columns)
        }

    except Exception as exc:
        filepath.unlink(missing_ok=True)
        if isinstance(exc, HTTPException):
            raise exc
        raise HTTPException(400, f"File processing failed: {exc}")


@app.get("/api/overview")
def overview(dataset_id: Optional[str] = None):
    if dataset_id is None:
        dataset_id = get_latest_dataset()

    df = get_dataset(dataset_id)

    summary = dataframe_summary(df)

    numeric = df.select_dtypes(include=np.number)

    chart_data = []

    for col in numeric.columns[:5]:
        values = df[col].dropna().head(100).tolist()

        for index, value in enumerate(values):
            chart_data.append({
                "index": index + 1,
                "column": col,
                "value": clean_value(value)
            })

    return {
        "dataset_id": dataset_id,
        "summary": summary,
        "chart_data": chart_data
    }


@app.get("/api/preview")
def preview(
    dataset_id: Optional[str] = None,
    limit: int = 50
):
    if dataset_id is None:
        dataset_id = get_latest_dataset()

    df = get_dataset(dataset_id)

    limit = max(1, min(limit, 200))

    rows = [
        {
            str(key): clean_value(value)
            for key, value in row.items()
        }
        for row in df.head(limit).to_dict(orient="records")
    ]

    return {
        "columns": list(df.columns),
        "rows": rows,
        "total_rows": len(df)
    }


@app.get("/api/insights")
def insights(dataset_id: Optional[str] = None):
    if dataset_id is None:
        dataset_id = get_latest_dataset()

    df = get_dataset(dataset_id)
    summary = dataframe_summary(df)

    messages = []

    if summary["missing_values"]:
        messages.append(
            f"Dataset contains {summary['missing_values']} missing values."
        )

    if summary["duplicate_rows"]:
        messages.append(
            f"{summary['duplicate_rows']} duplicate rows were found."
        )

    if not summary["numeric_columns"]:
        messages.append(
            "No numeric columns were found for numerical analysis."
        )

    for col, count in summary["outliers"].items():
        if count:
            messages.append(
                f"{col} contains {count} potential outliers."
            )

    if not messages:
        messages.append(
            "No major data quality issues were detected by the basic checks."
        )

    return {
        "summary": summary,
        "recommendations": messages
    }


@app.get("/api/gemini/models")
def gemini_models():
    models = discover_gemini_models()

    selected = choose_gemini_model(models)

    return {
        "models": models,
        "selected_model": selected,
        "status": "connected"
    }


@app.post("/api/ai/ask")
def ask_ai(request: QuestionRequest):
    question = request.question.strip()

    if not question:
        raise HTTPException(400, "Question cannot be empty.")

    if len(question) > 4000:
        raise HTTPException(400, "Question is too long.")

    dataset_id = request.dataset_id or get_latest_dataset()
    df = get_dataset(dataset_id)

    numeric = df.select_dtypes(include=np.number)
    numeric_summary = {}
    for column in numeric.columns[:12]:
        values = numeric[column].dropna()
        if not values.empty:
            numeric_summary[str(column)] = {
                "mean": round(float(values.mean()), 3),
                "min": round(float(values.min()), 3),
                "max": round(float(values.max()), 3)
            }

    sample = df.head(8).replace({np.nan: None}).to_dict(orient="records")
    context = {
        "rows": int(len(df)),
        "columns": [str(column) for column in df.columns[:30]],
        "missing_values": int(df.isna().sum().sum()),
        "duplicate_rows": int(df.duplicated().sum()),
        "numeric_summary": numeric_summary,
        "sample_rows": sample
    }

    selected_model = os.getenv("GEMINI_MODEL", "").strip().removeprefix("models/")
    if not selected_model:
        selected_model = choose_gemini_model(discover_gemini_models())

    client = get_gemini_client()

    prompt = f"""
You are InsightX AI Analyst, an expert data analyst.

Answer using the supplied dataset context.
Do not invent statistics or claim that you ran operations
that were not performed.

Explain findings in simple, clear language.
If the dataset does not contain enough information,
say so.

DATASET CONTEXT:
{json.dumps(context, default=str)}

USER QUESTION:
{question}
"""

    try:
        response = client.models.generate_content(
            model=selected_model,
            contents=prompt,
            config=genai_types.GenerateContentConfig(
                temperature=0.2,
                maxOutputTokens=384
            )
        )

        answer = response.text

        if not answer:
            raise ValueError("Gemini returned an empty response.")

        return {
            "answer": answer,
            "model": selected_model,
            "dataset_id": dataset_id
        }

    except Exception as exc:
        raise HTTPException(
            502,
            f"AI Analyst request failed: {str(exc)[:250]}"
        )


# --------------------------------------------------
# MACHINE LEARNING
# --------------------------------------------------

@app.post("/api/ml/analyze")
def ml_analyze(request: MLRequest):
    dataset_id = request.dataset_id or get_latest_dataset()
    df = get_dataset(dataset_id)

    numeric = df.select_dtypes(include=np.number).copy()

    if numeric.shape[1] < 1:
        raise HTTPException(
            400,
            "At least one numeric column is required for ML."
        )

    if len(numeric) < 5:
        raise HTTPException(
            400,
            "At least five rows are required for ML analysis."
        )

    target = request.target

    if target:
        if target not in df.columns:
            raise HTTPException(400, "Target column not found.")

        if target not in numeric.columns:
            raise HTTPException(
                400,
                "This ML endpoint currently requires a numeric target."
            )

        features = numeric.drop(columns=[target])
        y = numeric[target]

        if features.empty:
            raise HTTPException(
                400,
                "At least one numeric feature besides target is required."
            )

        valid = y.notna()
        features = features.loc[valid]
        y = y.loc[valid]

        if len(y) < 5:
            raise HTTPException(
                400,
                "Not enough complete target rows."
            )

        imputer = SimpleImputer(strategy="median")
        X = imputer.fit_transform(features)

        task = request.task

        if task == "auto":
            task = "classification" if y.nunique() <= 10 else "regression"

        if task == "classification":
            if y.nunique() < 2:
                raise HTTPException(
                    400,
                    "Classification needs at least two classes."
                )

            if y.value_counts().min() < 2:
                raise HTTPException(
                    400,
                    "Each class needs at least two samples."
                )

            stratify = y if y.value_counts().min() >= 2 else None

            X_train, X_test, y_train, y_test = train_test_split(
                X, y,
                test_size=0.2,
                random_state=42,
                stratify=stratify
            )

            model = RandomForestClassifier(
                n_estimators=100,
                random_state=42
            )

            model.fit(X_train, y_train)
            predictions = model.predict(X_test)

            return {
                "task": "classification",
                "target": target,
                "accuracy": round(
                    accuracy_score(y_test, predictions), 4
                ),
                "report": classification_report(
                    y_test,
                    predictions,
                    output_dict=True,
                    zero_division=0
                )
            }

        X_train, X_test, y_train, y_test = train_test_split(
            X, y,
            test_size=0.2,
            random_state=42
        )

        model = RandomForestRegressor(
            n_estimators=100,
            random_state=42
        )

        model.fit(X_train, y_train)
        predictions = model.predict(X_test)

        return {
            "task": "regression",
            "target": target,
            "mae": round(
                mean_absolute_error(y_test, predictions), 4
            ),
            "rmse": round(
                float(np.sqrt(mean_squared_error(y_test, predictions))), 4
            ),
            "r2": round(
                r2_score(y_test, predictions), 4
            )
        }

    # Unsupervised clustering when no target is selected.
    X = SimpleImputer(strategy="median").fit_transform(numeric)
    X = StandardScaler().fit_transform(X)

    clusters = min(3, len(X) - 1)

    model = KMeans(
        n_clusters=clusters,
        random_state=42,
        n_init=10
    )

    labels = model.fit_predict(X)

    return {
        "task": "clustering",
        "clusters": clusters,
        "inertia": round(float(model.inertia_), 4),
        "cluster_counts": {
            str(int(key)): int(value)
            for key, value in zip(
                *np.unique(labels, return_counts=True)
            )
        }
    }


# --------------------------------------------------
# PDF REPORT
# --------------------------------------------------

@app.get("/api/reports/pdf")
def generate_report(dataset_id: Optional[str] = None):
    if dataset_id is None:
        dataset_id = get_latest_dataset()

    df = get_dataset(dataset_id)
    summary = dataframe_summary(df)

    filename = f"InsightX_Report_{dataset_id[:8]}.pdf"
    filepath = DATA_DIR / filename

    pdf = canvas.Canvas(str(filepath), pagesize=A4)

    width, height = A4
    y = height - 55

    pdf.setTitle("InsightX Data Analytics Report")
    pdf.setFont("Helvetica-Bold", 22)
    pdf.drawString(45, y, "InsightX Analytics Report")

    y -= 35
    pdf.setFont("Helvetica", 10)
    pdf.drawString(45, y, f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    y -= 30

    pdf.setFont("Helvetica-Bold", 13)
    pdf.drawString(45, y, "Dataset Overview")
    y -= 22

    pdf.setFont("Helvetica", 10)

    lines = [
        f"Rows: {summary['rows']}",
        f"Columns: {summary['columns']}",
        f"Missing values: {summary['missing_values']}",
        f"Duplicate rows: {summary['duplicate_rows']}",
        f"Numeric columns: {len(summary['numeric_columns'])}",
        f"Categorical columns: {len(summary['categorical_columns'])}"
    ]

    for line in lines:
        pdf.drawString(50, y, line)
        y -= 17

    y -= 15
    pdf.setFont("Helvetica-Bold", 13)
    pdf.drawString(45, y, "Numerical Statistics")
    y -= 22

    pdf.setFont("Helvetica", 9)

    for col, stats in summary["statistics"].items():
        text_line = (
            f"{col}: Mean={stats['mean']}, "
            f"Median={stats['median']}, "
            f"Min={stats['min']}, Max={stats['max']}"
        )

        if y < 55:
            pdf.showPage()
            y = height - 55
            pdf.setFont("Helvetica", 9)

        pdf.drawString(50, y, text_line[:115])
        y -= 16

    pdf.save()

    return {
        "filename": filename,
        "download_url": f"/api/reports/download/{filename}"
    }


@app.get("/api/reports/download/{filename}")
def download_report(filename: str):
    from fastapi.responses import FileResponse

    if not re.fullmatch(r"InsightX_Report_[a-f0-9]{8}\.pdf", filename):
        raise HTTPException(400, "Invalid report filename.")

    filepath = (DATA_DIR / filename).resolve()

    if not filepath.is_relative_to(DATA_DIR.resolve()):
        raise HTTPException(400, "Invalid file path.")

    if not filepath.exists():
        raise HTTPException(404, "Report not found.")

    return FileResponse(
        filepath,
        media_type="application/pdf",
        filename=filename
    )


# --------------------------------------------------
# RUN
# --------------------------------------------------

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=8000,
        reload=True
    )
