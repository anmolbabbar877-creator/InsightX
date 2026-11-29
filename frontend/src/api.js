import axios from "axios";

let configuredApiUrl =
  import.meta.env.VITE_API_URL || "http://127.0.0.1:8000/api";

while (configuredApiUrl.endsWith("/")) {
  configuredApiUrl = configuredApiUrl.slice(0, -1);
}

const API_BASE_URL = configuredApiUrl.endsWith("/api")
  ? configuredApiUrl
  : configuredApiUrl + "/api";

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000
});

export async function getDatasets() {
  return (await api.get("/datasets")).data;
}

export async function uploadDataset(file) {
  const form = new FormData();
  form.append("file", file);

  return (
    await api.post("/upload", form, {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 120000
    })
  ).data;
}

export async function getOverview(id) {
  return (await api.get("/overview", {
    params: id ? { dataset_id: id } : {}
  })).data;
}

export async function getPreview(id) {
  return (await api.get("/preview", {
    params: id ? { dataset_id: id } : {}
  })).data;
}

export async function getInsights(id) {
  return (await api.get("/insights", {
    params: id ? { dataset_id: id } : {}
  })).data;
}

export async function getGeminiModels() {
  return (await api.get("/gemini/models")).data;
}

export async function askAI(question, id) {
  return (
    await api.post(
      "/ai/ask",
      {
        question,
        dataset_id: id
      },
      { timeout: 20000 }
    )
  ).data;
}

export async function runML(target, task, id) {
  return (await api.post("/ml/analyze", {
    target,
    task,
    dataset_id: id
  })).data;
}

export async function createPDF(id) {
  return (await api.get("/reports/pdf", {
    params: id ? { dataset_id: id } : {}
  })).data;
}

export function reportURL(filename) {
  return API_BASE_URL + "/reports/download/" + encodeURIComponent(filename);
}

export default api;
